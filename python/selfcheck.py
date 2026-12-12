"""
selfcheck.py - 20 quick checks of the safety and rule logic.  Run:  python selfcheck.py
If you edit ml_core.py (rules, sanitizing ...) run this again.
"""
import numpy as np
import pandas as pd

import ml_core as core


def expect_error(fn, text_part):
    try:
        fn()
    except ValueError as exc:
        assert text_part.lower() in str(exc).lower(), f"wrong error message: {exc}"
        return
    raise AssertionError(f"expected ValueError containing '{text_part}'")


# --- sanitization ---------------------------------------------------------
assert core.sanitize_text(None) == ""
assert core.sanitize_text(float("nan")) == ""
assert core.sanitize_text(12345) == "12345"
assert core.sanitize_text("<b>Hello</b>   world\x00\x07") == "Hello world"
assert "alert" not in core.sanitize_text("hi <script>alert(1)</script> there")
assert "alert" not in core.sanitize_text("&lt;script&gt;alert(1)&lt;/script&gt;ok")   # encoded tags too
assert "javascript:" not in core.sanitize_text("click javascript:alert(1)").lower()
assert len(core.sanitize_text("a" * 100_000, max_len=50)) == 50
assert core.sanitize_text(["x", "y"]) != ""                                          # lists do not crash

# --- CSV injection ---------------------------------------------------------
assert core.csv_safe("=1+1") == "'=1+1" and core.csv_safe("@SUM(A1)") == "'@SUM(A1)"
assert core.csv_safe("+923001234567") == "'+923001234567" and core.csv_safe("normal") == "normal"

# --- rules -------------------------------------------------------------------
R = core.rule_label
assert R("email", "hr") == "hr" and R("email", "careers") == "hr" and R("email", "jobs") == "hr"
assert R("email", "talent") == "hr" and R("email", "recruiting") == "hr"
assert R("email", "ceo") == "owner" and R("email", "founder") == "owner" and R("email", "owner") == "owner"
assert R("email", "co-founder") == "owner" and R("email", "managing.director") == "owner"
for generic in ["info", "sales", "support", "admin", "contact", "marketing"]:
    assert R("email", generic) is None, generic                                      # never forced to owner/hr
assert R("email", "hr.lahore") is None and R("email", "ahmed.khan") is None          # left to the ML model
assert R("phone", "") is None

# --- domain overlap guard ------------------------------------------------------
a = pd.DataFrame({"domain": ["x.pk", "y.pk"]})
b = pd.DataFrame({"domain": ["z.pk", "www.X.pk".lower().replace("www.", "")]})
expect_error(lambda: core.assert_no_domain_overlap(a, b), "DATA LEAK")
core.assert_no_domain_overlap(a, pd.DataFrame({"domain": ["z.pk"]}))
assert core.normalize_domain("https://www.TechVista.com.pk/about") == "techvista.com.pk"

# --- hybrid decision -------------------------------------------------------------
classes = ["hr", "other", "owner"]
proba = np.array([[0.05, 0.10, 0.85],     # confident owner
                  [0.40, 0.25, 0.35],     # unsure -> fallback to other
                  [0.10, 0.80, 0.10],     # confident other
                  [0.05, 0.10, 0.85]])    # model says owner, but a rule says hr
out = core.combine_rules_and_ml([None, None, None, "hr"], proba, classes, threshold=0.7)
assert list(out["role"]) == ["owner", "other", "other", "hr"], list(out["role"])
assert list(out["decision_source"]) == ["ml", "ml_low_conf", "ml", "rule"]
assert core.final_label("owner", "email") == "owner_email" and core.final_label("other", "phone") == "other"

# --- input validation --------------------------------------------------------------
good = pd.DataFrame([{"domain": "a.pk", "contact_type": "email", "contact_value": "hr@a.pk",
                      "surrounding_text": None, "nearest_heading": None, "source_url": None, "label": "hr"}])
feats = core.prepare_features(good)                                                  # None/NaN cells are fine
assert feats.loc[0, "surrounding_text"] == "notext" and feats.loc[0, "email_prefix"] == "hr"
expect_error(lambda: core.prepare_features(good.drop(columns=["nearest_heading"])), "Missing required")
expect_error(lambda: core.prepare_features(good.assign(label="owner_email")), "label")
expect_error(lambda: core.prepare_features(good.assign(label="")), "label")
expect_error(lambda: core.prepare_features(good.assign(contact_type="fax")), "contact_type")
expect_error(lambda: core.prepare_features(good.assign(contact_value="not-an-email")), "no '@'")
expect_error(lambda: core.prepare_features(good.assign(contact_type="phone", contact_value="12")), "fewer than 7")
assert core.mask_contacts("Mail hr@a.pk or ceo@a.pk or call 0300-1234567", "hr@a.pk").count("token") == 3

print("All self-checks passed.")
