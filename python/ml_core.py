"""
ml_core.py
==========
Shared building blocks for the ScrapeSense *Contact Role Classifier*.

The model answers ONE question: what is this contact's ROLE?
    owner  -> founder / CEO / managing director / owner
    hr     -> HR, careers, recruitment
    other  -> everything else (info@, sales@, support@, head-office phone ...)

Whether the contact is an email or a phone is decided by regex BEFORE the model
(the `contact_type` column), and is joined back at the end: owner + email -> owner_email.

This file is imported by:
    train_and_evaluate.py   (training + evaluation)
    your future classify.py (live inference called from Node.js)

Sections
    1. Constants
    2. Text sanitization + CSV-injection protection
    3. Validation (columns, labels, domains)
    4. Feature preparation
    5. Rules (high-confidence email prefixes)
    6. TF-IDF + Logistic Regression pipeline
    7. Hybrid decision (rules + ML + confidence threshold)
    8. Safe artifact saving / loading
"""
from __future__ import annotations

import hashlib
import html
import json
import platform
import re
import warnings
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

# ════════════════════════════════════════════════════════════════
# 1. CONSTANTS
# ════════════════════════════════════════════════════════════════
LABELS = ["owner", "hr", "other"]          # fixed order used in every report
FALLBACK_LABEL = "other"                   # used when the model is not confident
VALID_CHANNELS = {"email", "phone"}
MODEL_VERSION = "1.0.0"

# Columns your CSV files must contain (label is required for train/test only).
REQUIRED_COLUMNS = [
    "domain",            # website the contact was found on, e.g. "techvista.com.pk"
    "contact_type",      # "email" or "phone" (decided by regex in the crawler)
    "contact_value",     # e.g. "hr@techvista.com.pk" or "0300-1234567"
    "surrounding_text",  # text of the SAME DOM block as the contact (li / tr / card / p)
    "nearest_heading",   # closest heading above the contact: "Careers", "Our Team" ...
    "source_url",        # page URL: https://techvista.com.pk/careers
]
LABEL_COLUMN = "label"

# Maximum characters kept per field (protects memory and speed).
MAX_LEN = {
    "surrounding_text": 600,
    "nearest_heading": 150,
    "source_url": 300,
    "contact_value": 200,
    "domain": 120,
}
RAW_CAP = 20_000  # a raw cell longer than this is cut BEFORE any regex runs

# Columns the model actually reads (built by prepare_features).
FEATURE_COLUMNS = [
    "surrounding_text", "nearest_heading", "email_prefix",
    "url_tokens", "meta_tokens", "contact_type",
]

FREE_MAIL_DOMAINS = {
    "gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com",
    "icloud.com", "yahoo.co.uk", "ymail.com", "protonmail.com",
}


# ════════════════════════════════════════════════════════════════
# 2. TEXT SANITIZATION + CSV-INJECTION PROTECTION
# ════════════════════════════════════════════════════════════════
_SCRIPT_STYLE_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1\s*>", re.I | re.S)
_TAG_RE = re.compile(r"<[^>]+>")
_CTRL_RE = re.compile(r"[\x00-\x1f\x7f-\x9f]")
_JS_URI_RE = re.compile(r"\b(javascript|vbscript|data)\s*:", re.I)
_WS_RE = re.compile(r"\s+")


def sanitize_text(value, max_len: int = 500) -> str:
    """
    Turn ANY cell value into a short, safe, plain-text string.

    - None / NaN / numbers / lists never crash (they become "" or str(value))
    - HTML entities are decoded, <script>/<style> blocks and all tags removed
    - javascript:-style URIs and control characters removed
    - whitespace collapsed, length capped at `max_len`
    """
    try:
        if value is None or pd.isna(value):
            return ""
    except (TypeError, ValueError):
        pass  # lists etc. -> fall through to str()
    text = value if isinstance(value, str) else str(value)
    text = text[:RAW_CAP]                      # cap BEFORE running regexes
    text = html.unescape(text)                 # "&lt;script&gt;" -> "<script>"
    text = _SCRIPT_STYLE_RE.sub(" ", text)
    text = _TAG_RE.sub(" ", text)
    text = _JS_URI_RE.sub(" ", text)
    text = _CTRL_RE.sub(" ", text)
    text = _WS_RE.sub(" ", text).strip()
    return text[:max_len]


_CSV_DANGEROUS_START = ("=", "+", "-", "@", "\t", "\r")


def csv_safe(value) -> str:
    """
    Neutralize spreadsheet formula injection when WRITING a CSV that someone will
    open in Excel: a cell starting with = + - @ gets a leading apostrophe.
    (Side effect: phone numbers like +92300... are shown as '+92300...  - that is expected.)
    """
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(_CSV_DANGEROUS_START) else text


def csv_safe_frame(df: pd.DataFrame) -> pd.DataFrame:
    """Apply csv_safe to every text column of a DataFrame (returns a copy)."""
    out = df.copy()
    for col in out.columns:
        if out[col].dtype == object or str(out[col].dtype).startswith("str"):
            out[col] = out[col].map(csv_safe)
    return out


# ════════════════════════════════════════════════════════════════
# 3. VALIDATION HELPERS
# ════════════════════════════════════════════════════════════════
def _raise_if_any(mask: pd.Series, message: str) -> None:
    """Raise a clear error that points at the first bad rows."""
    if bool(mask.any()):
        rows = [int(i) + 2 for i in mask[mask].index[:5]]  # +2 = spreadsheet row incl. header
        raise ValueError(f"{message} -- {int(mask.sum())} bad row(s), e.g. spreadsheet row(s) {rows}")


def normalize_domain(value) -> str:
    """'https://www.TechVista.com.pk/about' -> 'techvista.com.pk'"""
    text = sanitize_text(value, MAX_LEN["domain"]).lower()
    if not text:
        return ""
    if "://" in text:
        text = urlparse(text).netloc or text
    text = text.split("/")[0].split(":")[0]
    return text[4:] if text.startswith("www.") else text


def assert_no_domain_overlap(train_df: pd.DataFrame, test_df: pd.DataFrame) -> None:
    """Leakage guard: a website must be in train OR test, never both."""
    overlap = set(train_df["domain"]) & set(test_df["domain"])
    if overlap:
        raise ValueError(
            f"DATA LEAK: {len(overlap)} domain(s) appear in BOTH train and test, "
            f"e.g. {sorted(overlap)[:5]}. Remove them from one of the files."
        )


# ════════════════════════════════════════════════════════════════
# 4. FEATURE PREPARATION
# ════════════════════════════════════════════════════════════════
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
_PHONE_RE = re.compile(r"\+?\d[\d\s().\-]{6,}\d")


def email_prefix(value: str) -> str:
    """'hr@x.pk' -> 'hr'"""
    return value.split("@")[0].lower() if "@" in value else ""


def mask_contacts(text: str, contact_value: str) -> str:
    """
    Replace the contact itself and any other email/phone in the text with neutral
    tokens, so the model learns from the WORDS around contacts instead of
    memorising specific emails or digits.
    """
    if contact_value:
        text = re.sub(re.escape(contact_value), " contacttoken ", text, flags=re.I)
    text = _EMAIL_RE.sub(" emailtoken ", text)
    text = _PHONE_RE.sub(" phonetoken ", text)
    return _WS_RE.sub(" ", text).strip()


def url_tokens(url: str) -> str:
    """'https://x.pk/about-us/team' -> 'about us team'  (path only, never the domain)."""
    path = urlparse(url).path.lower()
    tokens = re.findall(r"[a-z]+", path)
    return " ".join(tokens) if tokens else "rootpage"


def meta_tokens(contact_type: str, contact_value: str) -> str:
    """Small helper tokens: free-mail vs company mail, mobile vs landline."""
    if contact_type == "email":
        domain = contact_value.split("@")[-1].lower() if "@" in contact_value else ""
        return "freemail" if domain in FREE_MAIL_DOMAINS else "companymail"
    digits = re.sub(r"\D", "", contact_value)
    if digits.startswith("0092"):
        digits = "0" + digits[4:]
    elif digits.startswith("92"):
        digits = "0" + digits[2:]
    return "mobilephone" if (digits.startswith("03") and len(digits) == 11) else "landlinephone"


def prepare_features(raw: pd.DataFrame, require_label: bool = True) -> pd.DataFrame:
    """
    Validate + sanitize a raw DataFrame and build the model's feature columns.
    Never modifies `raw`. Raises ValueError with a clear message on bad data.
    The output has the SAME number of rows and the same index as the input.
    """
    needed = REQUIRED_COLUMNS + ([LABEL_COLUMN] if require_label else [])
    missing = [c for c in needed if c not in raw.columns]
    if missing:
        raise ValueError(f"Missing required column(s): {missing}. Found columns: {list(raw.columns)}")

    df = pd.DataFrame(index=raw.index)
    df["domain"] = raw["domain"].map(normalize_domain)
    df["contact_type"] = raw["contact_type"].map(lambda v: sanitize_text(v, 20).lower())
    df["contact_value"] = raw["contact_value"].map(lambda v: sanitize_text(v, MAX_LEN["contact_value"]))

    _raise_if_any(df["domain"] == "", "Empty 'domain'")
    _raise_if_any(~df["contact_type"].isin(VALID_CHANNELS),
                  f"contact_type must be one of {sorted(VALID_CHANNELS)}")
    _raise_if_any(df["contact_value"] == "", "Empty 'contact_value'")
    _raise_if_any((df["contact_type"] == "email") & ~df["contact_value"].str.contains("@", regex=False),
                  "contact_type='email' but contact_value has no '@'")
    _raise_if_any((df["contact_type"] == "phone") & (df["contact_value"].str.count(r"\d") < 7),
                  "contact_type='phone' but contact_value has fewer than 7 digits "
                  "(tip: save phone columns as TEXT in Excel so leading zeros survive)")

    block = raw["surrounding_text"].map(lambda v: sanitize_text(v, MAX_LEN["surrounding_text"]))
    heading = raw["nearest_heading"].map(lambda v: sanitize_text(v, MAX_LEN["nearest_heading"]))
    urls = raw["source_url"].map(lambda v: sanitize_text(v, MAX_LEN["source_url"]))

    prefixes = [email_prefix(v) if t == "email" else ""
                for t, v in zip(df["contact_type"], df["contact_value"])]
    masked = [mask_contacts(b, v) for b, v in zip(block, df["contact_value"])]

    # Placeholders keep every TF-IDF vocabulary non-empty (avoids "empty vocabulary" errors).
    df["email_prefix"] = [p or "noprefix" for p in prefixes]
    df["surrounding_text"] = [m or "notext" for m in masked]
    df["nearest_heading"] = [h or "noheading" for h in heading]
    df["url_tokens"] = [url_tokens(u) for u in urls]
    df["meta_tokens"] = [meta_tokens(t, v) for t, v in zip(df["contact_type"], df["contact_value"])]

    if require_label:
        df["label"] = raw["label"].map(lambda v: sanitize_text(v, 30).lower())
        _raise_if_any(~df["label"].isin(LABELS),
                      f"Empty or unexpected label (allowed exactly: {LABELS})")
    return df


def deduplicate(df: pd.DataFrame, name: str) -> pd.DataFrame:
    """Drop exact duplicate rows (all prepared columns identical)."""
    out = df.drop_duplicates().reset_index(drop=True)
    removed = len(df) - len(out)
    if removed:
        print(f"  [{name}] removed {removed} exact duplicate row(s)")
    return out


def report_label_conflicts(df: pd.DataFrame, name: str) -> int:
    """Warn when the SAME contact on the SAME site has different labels (usually a labeling mistake)."""
    key = df["domain"] + "|" + df["contact_type"] + "|" + df["contact_value"].str.lower()
    counts = df.groupby(key)["label"].nunique()
    bad = counts[counts > 1]
    if len(bad):
        print(f"  [WARNING][{name}] {len(bad)} contact(s) have CONFLICTING labels, e.g.:")
        for k in list(bad.index[:5]):
            print(f"      {k}")
    return int(len(bad))


# ════════════════════════════════════════════════════════════════
# 5. RULES  (only very clear email prefixes)
# ════════════════════════════════════════════════════════════════
# Matching ignores . _ -   so "co-founder", "co.founder", "cofounder" are the same.
HR_KEYS = {"hr", "careers", "career", "jobs", "job", "talent", "recruiting",
           "recruitment", "hiring", "humanresources", "hrteam"}
OWNER_KEYS = {"ceo", "founder", "cofounder", "owner", "managingdirector"}
# Generic mailboxes: a prefix alone NEVER proves owner/hr. (md@, director@, gm@ are also left to the ML model.)
GENERIC_KEYS = {"info", "sales", "support", "admin", "contact", "hello", "office", "enquiry",
                "inquiry", "enquiries", "inquiries", "marketing", "billing", "accounts",
                "webmaster", "noreply", "service", "services", "help", "mail", "team"}

if GENERIC_KEYS & (HR_KEYS | OWNER_KEYS):  # guard against accidental edits
    raise RuntimeError("A generic prefix must never also be an owner/hr rule key.")


def rule_label(contact_type: str, prefix: str):
    """Return 'owner' / 'hr' for a clear email prefix, else None (= 'rules abstain')."""
    if contact_type != "email" or not prefix or prefix == "noprefix":
        return None
    key = re.sub(r"[._\-]", "", prefix.split("+")[0].lower())
    if key in HR_KEYS:
        return "hr"
    if key in OWNER_KEYS:
        return "owner"
    return None


def apply_rules(feats: pd.DataFrame) -> list:
    return [rule_label(t, p) for t, p in zip(feats["contact_type"], feats["email_prefix"])]


def rule_only_predict(rule_labels: list) -> list:
    """Rule-only baseline: rules decide, everything else is 'other'."""
    return [r if r is not None else FALLBACK_LABEL for r in rule_labels]


# ════════════════════════════════════════════════════════════════
# 6. TF-IDF + LOGISTIC REGRESSION PIPELINE
# ════════════════════════════════════════════════════════════════
def build_pipeline(class_weight="balanced", C: float = 1.0, random_state: int = 42,
                   use_meta: bool = True) -> Pipeline:
    """
    One TF-IDF block per field (so 'careers' in the heading is a different feature
    than 'careers' in the surrounding text), all feeding one Logistic Regression.
    Because it is a Pipeline, fit() only ever sees training data - no leakage.
    """
    blocks = [
        ("ctx", TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, strip_accents="unicode"),
         "surrounding_text"),
        ("heading", TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True), "nearest_heading"),
        ("prefix", TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), sublinear_tf=True),
         "email_prefix"),
        ("url", TfidfVectorizer(token_pattern=r"[a-z]+"), "url_tokens"),
        ("channel", OneHotEncoder(handle_unknown="ignore"), ["contact_type"]),
    ]
    if use_meta:
        blocks.append(("meta", TfidfVectorizer(token_pattern=r"[a-z]+"), "meta_tokens"))
    return Pipeline([
        ("features", ColumnTransformer(blocks)),
        ("clf", LogisticRegression(max_iter=2000, C=C, class_weight=class_weight,
                                   random_state=random_state)),
    ])


# ════════════════════════════════════════════════════════════════
# 7. HYBRID DECISION  (rules -> ML -> confidence threshold)
# ════════════════════════════════════════════════════════════════
def combine_rules_and_ml(rule_labels: list, proba: np.ndarray, classes, threshold: float) -> pd.DataFrame:
    """
    For each contact:
      1. a clear rule fired                    -> use the rule            (source 'rule')
      2. else ML top probability >= threshold  -> use the ML label        (source 'ml')
      3. else (low confidence)                 -> 'other'                 (source 'ml_low_conf')
    """
    classes = np.asarray(classes)
    top_label = classes[proba.argmax(axis=1)]
    top_prob = proba.max(axis=1)

    roles, sources, confs = [], [], []
    for rule, label, p in zip(rule_labels, top_label, top_prob):
        if rule is not None:
            roles.append(rule); sources.append("rule"); confs.append(1.0)
        elif p >= threshold:
            roles.append(str(label)); sources.append("ml"); confs.append(float(p))
        elif label == FALLBACK_LABEL:
            roles.append(FALLBACK_LABEL); sources.append("ml"); confs.append(float(p))
        else:
            roles.append(FALLBACK_LABEL); sources.append("ml_low_conf"); confs.append(float(p))
    return pd.DataFrame({
        "role": roles, "decision_source": sources, "confidence": confs,
        "rule_label": rule_labels, "ml_label": top_label, "ml_confidence": top_prob,
    })


def final_label(role: str, channel: str) -> str:
    """('owner','email') -> 'owner_email';  'other' stays 'other'."""
    return FALLBACK_LABEL if role == FALLBACK_LABEL else f"{role}_{channel}"


class HybridContactClassifier:
    """Trained pipeline + threshold. Use .predict(raw_dataframe) for live inference."""

    def __init__(self, pipeline: Pipeline, threshold: float, metadata: dict | None = None):
        self.pipeline = pipeline
        self.threshold = float(threshold)
        self.metadata = metadata or {}
        self.classes_ = list(pipeline.named_steps["clf"].classes_)

    def predict(self, raw: pd.DataFrame) -> pd.DataFrame:
        """raw needs REQUIRED_COLUMNS (no label). Returns one row per input row, same order."""
        feats = prepare_features(raw, require_label=False)
        proba = self.pipeline.predict_proba(feats)
        out = combine_rules_and_ml(apply_rules(feats), proba, self.classes_, self.threshold)
        out.insert(0, "contact_type", feats["contact_type"].values)
        out.insert(0, "contact_value", feats["contact_value"].values)
        out["final_label"] = [final_label(r, c) for r, c in zip(out["role"], out["contact_type"])]
        return out


# ════════════════════════════════════════════════════════════════
# 8. SAFE ARTIFACT SAVING / LOADING
# ════════════════════════════════════════════════════════════════
MODEL_FILE = "contact_role_model.joblib"
META_FILE = "metadata.json"


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def save_artifacts(pipeline: Pipeline, threshold: float, out_dir, extra: dict | None = None) -> dict:
    """Save model + metadata.json (version, threshold, classes, columns, SHA-256 of the model file)."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    model_path = out / MODEL_FILE
    joblib.dump(pipeline, model_path)
    metadata = {
        "model_version": MODEL_VERSION,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "classes": list(pipeline.named_steps["clf"].classes_),
        "threshold": float(threshold),
        "feature_columns": FEATURE_COLUMNS,
        "required_input_columns": REQUIRED_COLUMNS,
        "rule_keys": {"hr": sorted(HR_KEYS), "owner": sorted(OWNER_KEYS)},
        "sklearn_version": sklearn.__version__,
        "python_version": platform.python_version(),
        "model_file": MODEL_FILE,
        "model_sha256": _sha256(model_path),
        **(extra or {}),
    }
    (out / META_FILE).write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return metadata


def load_artifacts(model_dir) -> HybridContactClassifier:
    """
    Load a model saved by save_artifacts().

    SECURITY: .joblib files are pickles - loading one can run arbitrary code.
    Only load files YOU trained. The SHA-256 check below catches corruption or
    a swapped model file, but it is NOT a security boundary if an attacker can
    edit both files. Never load a model from the internet or from users.
    """
    d = Path(model_dir)
    meta_path, model_path = d / META_FILE, d / MODEL_FILE
    if not meta_path.is_file() or not model_path.is_file():
        raise FileNotFoundError(f"Expected {META_FILE} and {MODEL_FILE} inside {d}")
    metadata = json.loads(meta_path.read_text(encoding="utf-8"))
    if _sha256(model_path) != metadata.get("model_sha256"):
        raise ValueError("Model file hash does not match metadata.json - refusing to load.")
    if metadata.get("sklearn_version") != sklearn.__version__:
        warnings.warn(f"Model trained with scikit-learn {metadata.get('sklearn_version')}, "
                      f"you have {sklearn.__version__}. Retrain if predictions look odd.")
    pipeline = joblib.load(model_path)
    clf = HybridContactClassifier(pipeline, metadata["threshold"], metadata)
    if clf.classes_ != metadata["classes"]:
        raise ValueError("Model classes do not match metadata.json - refusing to use.")
    return clf
