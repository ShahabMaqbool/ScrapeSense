"""
make_demo_data.py
=================
Creates SYNTHETIC demo files so you can run the pipeline in 1 minute:
    data/demo_train.csv
    data/demo_golden_test.csv     (different domains from train)

!! DEMO ONLY !!  The rows are generated from templates I wrote, so any score you get
on them says NOTHING about real websites. They only prove the code runs end to end.
Replace them with your real crawler output (same column names) for the real model.
"""
import random
from pathlib import Path

import pandas as pd

random.seed(7)

WORD_A = ["alpha", "nexus", "vertex", "orbit", "prime", "zenith", "apex", "nova", "pioneer", "crescent",
          "falcon", "indus", "karakoram", "bright", "swift", "delta", "omega", "unity", "summit", "royal",
          "sapphire", "emerald", "horizon", "vision", "global"]
WORD_B = ["tech", "soft", "systems", "traders", "solutions", "labs", "group", "industries", "logistics",
          "builders", "digital", "textiles", "pharma", "foods"]
SUFFIX = [".com.pk", ".pk", ".com"]

PERSONAL = ["ahmed.khan", "m.raza", "sana.malik", "bilal", "usman.tariq", "ayesha", "kamran.ali", "h.siddiqui"]
OWNER_EXPLICIT = ["ceo", "founder", "owner", "managing.director", "co-founder"]
HR_EXPLICIT = ["hr", "careers", "jobs", "hiring", "recruitment", "talent"]
GENERIC = ["info", "contact", "sales", "support", "hello", "admin", "marketing", "accounts"]
FILLER = ["", "", " | Lahore office", " (Mon-Sat 9-6)", " Karachi branch", " Urdu / English", " Islamabad"]

OWNER_EMAIL_TXT = ["Our {r}: {c}", "Contact the {r} directly at {c}", "{r} - {c}", "Message from the {r}: write to {c}",
                   "For partnerships reach our {r} at {c}"]
OWNER_ROLES = ["CEO", "Founder", "Managing Director", "Owner", "Director", "Chairman"]
HR_EMAIL_TXT = ["Send your CV to {c}", "Apply for open positions: {c}", "Join our team - email {c}",
                "Recruitment: {c}", "Interested in a career with us? Write to {c}"]
OTHER_EMAIL_TXT = ["For general inquiries write to {c}", "Sales and support: {c}", "Reach us at {c}",
                   "Founded in 1998 we serve clients nationwide. Email {c}", "Careers page is below. General mail: {c}",
                   "Write to us: {c}"]
OWNER_PHONE_TXT = ["Founder direct line: {c}", "CEO mobile / WhatsApp: {c}", "Managing Director: {c}"]
HR_PHONE_TXT = ["HR department: {c}", "Recruitment helpline: {c}", "Careers enquiries call {c}"]
OTHER_PHONE_TXT = ["Head office: {c}", "Call us: {c}", "Customer support: {c}", "Main line {c}"]

OWNER_HEAD = ["Leadership", "Our Team", "About Us", "Meet the Founder", "Message from the CEO", ""]
HR_HEAD = ["Careers", "Join Us", "Work With Us", "Jobs", ""]
OTHER_HEAD = ["Contact Us", "Get in Touch", "Contact", "", "Head Office"]


def mobile():
    d = random.randint(0, 9)
    n = random.randint(1000000, 9999999)
    return random.choice([f"03{d}{random.randint(0, 9)}-{n}", f"+92 3{d}{random.randint(0, 9)} {n}",
                          f"03{d}{random.randint(0, 9)}{n}"])


def landline():
    return random.choice([f"042-{random.randint(35000000, 35999999)}", f"051-{random.randint(2000000, 8999999)}",
                          f"+92-21-{random.randint(34000000, 34999999)}"])


def decorate(txt):
    txt += random.choice(FILLER)
    r = random.random()
    if r < 0.05:
        txt = f"<p><b>{txt}</b></p>"
    elif r < 0.07:
        return None  # missing cell
    return txt


def page(kind, domain):
    path = {"owner": random.choice(["about", "team", "leadership", "contact"]),
            "hr": random.choice(["careers", "jobs", "contact", "about"]),
            "other": random.choice(["contact", "", "contact-us", "about"])}[kind]
    return f"https://{domain}/{path}"


def row(domain, ctype, value, kind, text, head):
    return {"domain": domain, "contact_type": ctype, "contact_value": value,
            "surrounding_text": decorate(text.format(c=value, r=random.choice(OWNER_ROLES))),
            "nearest_heading": random.choice(head), "source_url": page(kind, domain), "label": kind}


def rows_for(domain):
    out = []
    # --- owner email ---
    if random.random() < 0.65:
        pre = random.choices([random.choice(OWNER_EXPLICIT), random.choice(PERSONAL), random.choice(GENERIC[:2])],
                             weights=[40, 45, 15])[0]
        out.append(row(domain, "email", f"{pre}@{domain}", "owner", random.choice(OWNER_EMAIL_TXT), OWNER_HEAD))
    # --- hr email ---
    if random.random() < 0.55:
        pre = random.choices([random.choice(HR_EXPLICIT), "hr.lahore", random.choice(PERSONAL), "info"],
                             weights=[55, 15, 15, 15])[0]
        out.append(row(domain, "email", f"{pre}@{domain}", "hr", random.choice(HR_EMAIL_TXT), HR_HEAD))
    # --- other emails (never reuse an address already used above) ---
    used = {r["contact_value"] for r in out}
    free = [g for g in GENERIC if f"{g}@{domain}" not in used]
    for pre in random.sample(free, k=min(len(free), random.choice([1, 1, 2]))):
        out.append(row(domain, "email", f"{pre}@{domain}", "other",
                       random.choice(OTHER_EMAIL_TXT), OTHER_HEAD))
    # --- phones ---
    if random.random() < 0.35:
        out.append(row(domain, "phone", mobile(), "owner", random.choice(OWNER_PHONE_TXT), OWNER_HEAD))
    if random.random() < 0.30:
        out.append(row(domain, "phone", random.choice([mobile(), landline()]), "hr",
                       random.choice(HR_PHONE_TXT), HR_HEAD))
    for _ in range(random.choice([1, 1, 2])):
        out.append(row(domain, "phone", landline(), "other", random.choice(OTHER_PHONE_TXT), OTHER_HEAD))
    return out


def main():
    domains = set()
    while len(domains) < 110:
        domains.add(random.choice(WORD_A) + random.choice(WORD_B) + random.choice(SUFFIX))
    domains = sorted(domains)
    random.shuffle(domains)
    train_domains, test_domains = domains[:80], domains[80:]

    train = [r for d in train_domains for r in rows_for(d)]
    test = [r for d in test_domains for r in rows_for(d)]

    # Edge cases that exercise the safety code (train only):
    train.append({**train[0]})  # an exact duplicate row
    train.append({"domain": train_domains[0], "contact_type": "email", "contact_value": f"info@{train_domains[0]}",
                  "surrounding_text": "x" * 6000 + " <script>alert(1)</script> =HYPERLINK(\"http://evil\")",
                  "nearest_heading": None, "source_url": None, "label": "other"})

    out_dir = Path("data")
    out_dir.mkdir(exist_ok=True)
    pd.DataFrame(train).to_csv(out_dir / "demo_train.csv", index=False, encoding="utf-8")
    pd.DataFrame(test).to_csv(out_dir / "demo_golden_test.csv", index=False, encoding="utf-8")
    print(f"demo_train.csv        : {len(train)} rows, {len(train_domains)} domains")
    print(f"demo_golden_test.csv  : {len(test)} rows, {len(test_domains)} domains")
    print("DEMO DATA ONLY - scores on it are meaningless for real websites.")


if __name__ == "__main__":
    main()
