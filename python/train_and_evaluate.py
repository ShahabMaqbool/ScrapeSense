#!/usr/bin/env python3
"""
train_and_evaluate.py
=====================
Train and honestly evaluate the ScrapeSense Contact Role Classifier.

    python train_and_evaluate.py --train data/train.csv --test data/golden_test.csv

What it does, in order:
    1. Load + validate + sanitize both CSVs (columns, labels, bad cells)
    2. Remove exact duplicates, warn about conflicting labels
    3. Assert ZERO domain overlap between train and test
    4. Audit the rules on TRAIN data (do they agree with your labels?)
    5. Tune the confidence threshold with domain-grouped cross-validation on TRAIN only
    6. Fit the final model on all TRAIN rows
    7. Evaluate on the golden TEST set ONCE: majority baseline, rules only, ML only, hybrid
    8. Save error list, text report and model files (+ metadata)

The test file is never used to fit anything and never used to choose the threshold.
"""
import argparse
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import GroupKFold, cross_val_predict

import ml_core as core

HERE = Path(__file__).resolve().parent     # model/report folders default to THIS folder, wherever you run from
MAX_CSV_BYTES = 100 * 1024 * 1024   # refuse absurdly large files
MIN_TRAIN_PER_CLASS = 30            # below this the model is unreliable (warning only)
MIN_TEST_PER_CLASS = 15             # below this test metrics are very noisy (warning only)

REPORT_LINES = []


def say(text: str = "") -> None:
    """print() that also stores the line for the saved report."""
    print(text)
    REPORT_LINES.append(text)


# ────────────────────────────────────────────────────────────────
# Loading and data checks
# ────────────────────────────────────────────────────────────────
def load_csv(path: str) -> pd.DataFrame:
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"File not found: {p}")
    if p.stat().st_size > MAX_CSV_BYTES:
        raise ValueError(f"{p} is larger than {MAX_CSV_BYTES // (1024 * 1024)} MB - refusing to load.")
    # dtype=str keeps phone numbers like 0300-... intact (no number parsing).
    return pd.read_csv(p, dtype=str, encoding="utf-8-sig")


def check_class_support(df: pd.DataFrame, name: str, min_rows: int, must_have_all: bool) -> None:
    counts = df["label"].value_counts().reindex(core.LABELS, fill_value=0)
    say(f"{name}: {len(df)} rows from {df['domain'].nunique()} domains")
    for label, n in counts.items():
        say(f"    {label:<6} {n:>5}")
        if n == 0 and must_have_all:
            raise ValueError(f"{name} has ZERO '{label}' rows - the model cannot learn that class.")
        if n < min_rows:
            say(f"    [WARNING] only {n} '{label}' rows in {name} (recommended >= {min_rows}).")


def rule_audit(df: pd.DataFrame, rules: list) -> None:
    """On TRAIN data: how often do rules fire, and how often do they agree with your labels?"""
    fired = pd.Series([r is not None for r in rules], index=df.index)
    if not fired.any():
        say("  Rules never fired on the training data.")
        return
    agree = (pd.Series(rules, index=df.index)[fired] == df.loc[fired, "label"]).mean()
    say(f"  Rules fired on {int(fired.sum())}/{len(df)} rows ({fired.mean():.0%}); "
        f"agree with your labels on {agree:.1%} of those.")
    if agree < 0.9:
        say("  [WARNING] Rules disagree with your labels a lot. Check the labels OR the rule keys.")


# ────────────────────────────────────────────────────────────────
# Threshold tuning (TRAIN data only, domain-grouped CV)
# ────────────────────────────────────────────────────────────────
def macro_f1(y_true, y_pred) -> float:
    return float(f1_score(y_true, y_pred, labels=core.LABELS, average="macro", zero_division=0))


def tune_threshold(train_df, rules, args):
    y = train_df["label"].values
    groups = train_df["domain"].values
    n_splits = min(args.cv_splits, len(set(groups)))
    if n_splits < 3:
        raise ValueError("Need at least 3 different domains in the train file for cross-validation.")

    pipe = core.build_pipeline(args.class_weight, args.C, args.seed, not args.no_meta)
    # Out-of-fold probabilities: every row is predicted by a model that never saw its domain.
    oof = cross_val_predict(pipe, train_df, y, groups=groups,
                            cv=GroupKFold(n_splits=n_splits), method="predict_proba")
    classes = sorted(set(y))

    grid = np.round(np.arange(0.40, 0.901, 0.05), 2)
    rows = []
    for t in grid:
        pred = core.combine_rules_and_ml(rules, oof, classes, t)["role"]
        rows.append({"threshold": float(t), "cv_macro_f1": macro_f1(y, pred)})
    table = pd.DataFrame(rows)
    # best macro-F1; on ties prefer the HIGHER threshold (precision-first for cold outreach)
    best = table.sort_values(["cv_macro_f1", "threshold"], ascending=[False, False]).iloc[0]

    cv_ml_only = macro_f1(y, [classes[i] for i in oof.argmax(axis=1)])
    cv_rules = macro_f1(y, core.rule_only_predict(rules))
    return float(best["threshold"]), table, {
        "cv_splits": n_splits, "cv_macro_f1_hybrid": float(best["cv_macro_f1"]),
        "cv_macro_f1_ml_only": cv_ml_only, "cv_macro_f1_rules_only": cv_rules,
    }


# ────────────────────────────────────────────────────────────────
# Evaluation helpers
# ────────────────────────────────────────────────────────────────
def evaluate_system(name, y_true, y_pred) -> dict:
    per_class = f1_score(y_true, y_pred, labels=core.LABELS, average=None, zero_division=0)
    say(f"\n── {name} " + "─" * max(0, 60 - len(name)))
    say(classification_report(y_true, y_pred, labels=core.LABELS, digits=3, zero_division=0))
    cm = confusion_matrix(y_true, y_pred, labels=core.LABELS)
    say("Confusion matrix (rows = true, columns = predicted), order: " + ", ".join(core.LABELS))
    say(str(cm))
    return {"name": name, "accuracy": float(accuracy_score(y_true, y_pred)),
            "macro_f1": macro_f1(y_true, y_pred),
            "owner_f1": float(per_class[0]), "hr_f1": float(per_class[1])}


def cluster_bootstrap_ci(y_true, y_pred, domains, n_boot=500, seed=42):
    """95% interval for macro-F1, resampling WHOLE DOMAINS (rows of one site are not independent)."""
    rng = np.random.default_rng(seed)
    y_true, y_pred, domains = map(np.asarray, (y_true, y_pred, domains))
    by_domain = {d: np.where(domains == d)[0] for d in np.unique(domains)}
    keys = list(by_domain)
    scores = []
    for _ in range(n_boot):
        picked = rng.choice(len(keys), size=len(keys), replace=True)
        idx = np.concatenate([by_domain[keys[i]] for i in picked])
        scores.append(macro_f1(y_true[idx], y_pred[idx]))
    return tuple(np.percentile(scores, [2.5, 97.5]))


def print_top_features(pipeline, n=8) -> None:
    """Sanity check: which tokens push each class? Domain names or random junk here = leakage."""
    try:
        names = pipeline.named_steps["features"].get_feature_names_out()
        coefs = pipeline.named_steps["clf"].coef_
        classes = pipeline.named_steps["clf"].classes_
    except Exception as exc:  # inspection must never break training
        say(f"(could not list top features: {exc})")
        return
    say("\nTop features per class (field__token). Look for words that make sense:")
    for i, cls in enumerate(classes):
        top = np.argsort(coefs[i])[::-1][:n]
        say(f"  {cls:<6}: " + ", ".join(str(names[j]) for j in top))


def export_errors(test_df, decisions, path: Path) -> int:
    out = test_df.copy()
    out["predicted"] = decisions["role"].values
    out["decision_source"] = decisions["decision_source"].values
    out["confidence"] = decisions["confidence"].round(3).values
    wrong = out[out["label"] != out["predicted"]]
    cols = ["domain", "contact_type", "contact_value", "label", "predicted", "decision_source",
            "confidence", "email_prefix", "nearest_heading", "url_tokens", "surrounding_text"]
    core.csv_safe_frame(wrong[cols]).to_csv(path, index=False, encoding="utf-8-sig")
    return len(wrong)


# ────────────────────────────────────────────────────────────────
# Main
# ────────────────────────────────────────────────────────────────
def main() -> None:
    ap = argparse.ArgumentParser(description="Train + evaluate the ScrapeSense contact role classifier")
    ap.add_argument("--train", required=True, help="training CSV")
    ap.add_argument("--test", required=True, help="golden hand-labeled test CSV (separate domains)")
    ap.add_argument("--out", default=str(HERE / "models"), help="folder for model + metadata.json (classify.py reads this)")
    ap.add_argument("--reports", default=str(HERE / "reports"), help="folder for report + error list")
    ap.add_argument("--threshold", type=float, default=None,
                    help="fix the threshold (e.g. 0.7) instead of tuning it with CV")
    ap.add_argument("--cv-splits", type=int, default=5)
    ap.add_argument("--class-weight", default="balanced", choices=["balanced", "none"])
    ap.add_argument("--C", type=float, default=1.0, help="Logistic Regression regularization strength")
    ap.add_argument("--no-meta", action="store_true", help="drop the freemail/mobile helper tokens")
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()
    if args.class_weight == "none":
        args.class_weight = None

    # 1-2. load, validate, sanitize, dedupe
    say("STEP 1: loading and validating data")
    train_df = core.deduplicate(core.prepare_features(load_csv(args.train)), "train")
    test_df = core.deduplicate(core.prepare_features(load_csv(args.test)), "test")
    core.report_label_conflicts(train_df, "train")
    core.report_label_conflicts(test_df, "test")

    # 3. leakage guard
    core.assert_no_domain_overlap(train_df, test_df)
    say("  OK: zero domain overlap between train and test")

    check_class_support(train_df, "TRAIN", MIN_TRAIN_PER_CLASS, must_have_all=True)
    check_class_support(test_df, "TEST ", MIN_TEST_PER_CLASS, must_have_all=False)

    # 4. rules
    say("\nSTEP 2: auditing rules on TRAIN data")
    train_rules = core.apply_rules(train_df)
    test_rules = core.apply_rules(test_df)
    rule_audit(train_df, train_rules)

    # 5. threshold
    say("\nSTEP 3: choosing the confidence threshold (train data only)")
    if args.threshold is not None:
        threshold, cv_info = args.threshold, {}
        say(f"  Using fixed threshold {threshold:.2f} (no tuning)")
    else:
        threshold, table, cv_info = tune_threshold(train_df, train_rules, args)
        say(f"  {cv_info['cv_splits']}-fold domain-grouped CV, macro-F1 by threshold:")
        for _, r in table.iterrows():
            say(f"    {r['threshold']:.2f}  ->  {r['cv_macro_f1']:.3f}")
        say(f"  Chosen threshold: {threshold:.2f}")
        say(f"  CV macro-F1: rules only {cv_info['cv_macro_f1_rules_only']:.3f} | "
            f"ML only {cv_info['cv_macro_f1_ml_only']:.3f} | "
            f"hybrid {cv_info['cv_macro_f1_hybrid']:.3f}")

    # 6. final fit (train only)
    say("\nSTEP 4: fitting the final model on all TRAIN rows")
    pipeline = core.build_pipeline(args.class_weight, args.C, args.seed, not args.no_meta)
    pipeline.fit(train_df, train_df["label"].values)
    print_top_features(pipeline)

    # 7. evaluate on golden test (first and only time the test set is touched)
    say("\nSTEP 5: evaluating on the GOLDEN TEST set")
    y_true = test_df["label"].values
    classes = list(pipeline.named_steps["clf"].classes_)
    proba = pipeline.predict_proba(test_df)
    ml_only = [classes[i] for i in proba.argmax(axis=1)]
    decisions = core.combine_rules_and_ml(test_rules, proba, classes, threshold)
    majority = train_df["label"].value_counts().idxmax()

    results = [
        evaluate_system(f"Baseline: always '{majority}'", y_true, [majority] * len(y_true)),
        evaluate_system("Rules only", y_true, core.rule_only_predict(test_rules)),
        evaluate_system("ML only (no rules, no threshold)", y_true, ml_only),
        evaluate_system(f"HYBRID (rules + ML + threshold {threshold:.2f})", y_true, decisions["role"].values),
    ]

    say("\nHybrid by channel (phones are expected to be weaker - there is no email prefix):")
    for channel in ["email", "phone"]:
        mask = (test_df["contact_type"] == channel).values
        if mask.any():
            say(f"  {channel:<5}: {int(mask.sum()):>4} rows, "
                f"macro-F1 {macro_f1(y_true[mask], decisions['role'].values[mask]):.3f}")

    low, high = cluster_bootstrap_ci(y_true, decisions["role"].values, test_df["domain"].values,
                                     seed=args.seed)
    say(f"\nHybrid macro-F1 95% interval (resampling domains): {low:.3f} - {high:.3f}")
    say("  A wide interval means the test set is too small to trust the single number.")

    say("\nSUMMARY (golden test set)")
    say(f"  {'system':<46}{'acc':>7}{'macroF1':>9}{'ownerF1':>9}{'hrF1':>7}")
    for r in results:
        say(f"  {r['name']:<46}{r['accuracy']:>7.3f}{r['macro_f1']:>9.3f}{r['owner_f1']:>9.3f}{r['hr_f1']:>7.3f}")
    hybrid, rules_only = results[3], results[1]
    if max(results[2]["macro_f1"], hybrid["macro_f1"]) >= 0.98:
        say("\n  [SUSPICIOUS] A near-perfect score on real web data is very unlikely. Check for leakage "
            "(same site in train and test, labels copied from rules) or a test set that is too easy. "
            "If you are using the demo files, this is expected - they are toy data.")
    if hybrid["macro_f1"] <= rules_only["macro_f1"]:
        say("\n  [HONEST NOTE] The hybrid does NOT beat rules-only on macro-F1. "
            "Get more/better training data before claiming the ML adds value.")

    # 8. save
    reports_dir = Path(args.reports)
    reports_dir.mkdir(parents=True, exist_ok=True)
    n_wrong = export_errors(test_df, decisions, reports_dir / "test_errors.csv")
    say(f"\n{n_wrong} test error(s) written to {reports_dir / 'test_errors.csv'} - READ THEM before finalizing.")

    metadata = core.save_artifacts(pipeline, threshold, args.out, extra={
        "n_train_rows": int(len(train_df)),
        "n_train_domains": int(train_df["domain"].nunique()),
        "train_label_counts": {k: int(v) for k, v in train_df["label"].value_counts().items()},
        "class_weight": args.class_weight,
        "C": args.C,
        "uses_meta_tokens": not args.no_meta,
        "cross_validation": cv_info,
        "golden_test_hybrid_macro_f1": hybrid["macro_f1"],
        "golden_test_rows": int(len(test_df)),
    })
    say(f"Model saved to {Path(args.out) / core.MODEL_FILE}  (sha256 {metadata['model_sha256'][:12]}...)")
    (reports_dir / "evaluation_report.txt").write_text("\n".join(REPORT_LINES), encoding="utf-8")
    say(f"Report saved to {reports_dir / 'evaluation_report.txt'}")


if __name__ == "__main__":
    main()
