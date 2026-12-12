#!/usr/bin/env python3
"""
classify.py - live inference, called by Node.js (services/scraping/mlClassifier.js)
=================================================================================
Reads ONE JSON object from stdin, writes ONE JSON object to stdout. Nothing else is printed
to stdout (warnings and errors go to stderr).

INPUT
  {"contacts": [
      {"domain": "techvista.com.pk", "contact_type": "email", "contact_value": "hr@techvista.com.pk",
       "surrounding_text": "Send your CV to hr@techvista.com.pk", "nearest_heading": "Careers",
       "source_url": "https://techvista.com.pk/careers"},
      ... ]}

OUTPUT
  {"results": [{"value": "hr@techvista.com.pk", "label": "hr_email", "role": "hr",
                "confidence": 1.0, "source": "rule"}, ...],
   "method": "hybrid" | "rules_only", "error": null}

  - `results` has exactly one entry per input contact, in the same order.
  - `label` is role + channel (owner_email, hr_email, owner_phone, hr_phone, other).
  - A malformed contact never crashes the batch: it gets label "other", source "invalid_input".
  - If the trained model is missing, the clear email-prefix rules still work (method "rules_only").

Run by hand to test:
  echo '{"contacts":[{"domain":"a.pk","contact_type":"email","contact_value":"hr@a.pk",
         "surrounding_text":"","nearest_heading":"","source_url":""}]}' | python classify.py
"""
import json
import os
import sys
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import ml_core as core  # noqa: E402

MODEL_DIR = Path(os.environ.get("ML_MODEL_DIR", HERE / "models"))
MAX_CONTACTS = 500   # hard cap per call (protects memory)


def invalid_result(contact) -> dict:
    value = contact.get("contact_value", "") if isinstance(contact, dict) else ""
    return {"value": str(value)[:200], "label": core.FALLBACK_LABEL, "role": core.FALLBACK_LABEL,
            "confidence": 0.0, "source": "invalid_input"}


def to_result(row) -> dict:
    return {"value": row["contact_value"], "label": row["final_label"], "role": row["role"],
            "confidence": round(float(row["confidence"]), 4), "source": row["decision_source"]}


def classify_valid(frame: pd.DataFrame, classifier):
    """Run the hybrid model, or rules only when no model is available."""
    if classifier is not None:
        out = classifier.predict(frame)
        return [to_result(r) for _, r in out.iterrows()], "hybrid"

    feats = core.prepare_features(frame, require_label=False)
    roles = core.rule_only_predict(core.apply_rules(feats))
    results = [{"value": v, "label": core.final_label(r, t), "role": r,
                "confidence": 1.0 if r != core.FALLBACK_LABEL else 0.5, "source": "rule"}
               for v, t, r in zip(feats["contact_value"], feats["contact_type"], roles)]
    return results, "rules_only"


def main() -> None:
    try:
        payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
        contacts = payload.get("contacts", [])
        if not isinstance(contacts, list):
            raise ValueError("'contacts' must be a list")
    except Exception as exc:
        print(json.dumps({"results": [], "method": None, "error": f"Bad input: {exc}"}))
        sys.exit(1)

    overflow = max(0, len(contacts) - MAX_CONTACTS)
    contacts = contacts[:MAX_CONTACTS]

    try:
        classifier = core.load_artifacts(MODEL_DIR)
    except Exception as exc:
        print(f"[classify.py] model not loaded ({exc}) - using rules only", file=sys.stderr)
        classifier = None

    # Try the whole batch; if one bad row breaks it, fall back to row-by-row so only that row is lost.
    try:
        results, method = classify_valid(pd.DataFrame(contacts), classifier)
    except Exception:
        results, method = [], "hybrid" if classifier else "rules_only"
        for c in contacts:
            try:
                res, method = classify_valid(pd.DataFrame([c]), classifier)
                results.append(res[0])
            except Exception:
                results.append(invalid_result(c))

    results += [invalid_result({}) for _ in range(overflow)]
    print(json.dumps({"results": results, "method": method, "error": None}))


if __name__ == "__main__":
    main()
