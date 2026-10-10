"""Research provenance must not silently become a verified truth claim."""
import unittest
from .viewspec import validate_document


def view():
    ev = [{"path": "specs/research.md", "line": 1, "snippet": "Option cites docs; verification missing."}]
    def n(id, kind, **extra):
        return {"id": id, "kind": kind, "label": id, "evidence": ev, **extra}
    return {"view_id": "research", "question": "What was recorded?", "notation": "research.network",
            "why_this_notation": "Recorded evidence provenance", "perspective": "research",
            "basis": [{"path": "specs/research.md", "sha256": "a" * 64}],
            "elements": [n("q", "question"), n("o", "option"), n("f", "finding", status="unverified"),
                         n("s", "source", url="https://example.org/docs", accessed="2026-10-02")],
            "edges": [{"id": "e", "kind": "cites", "from": "f", "to": "s", "label": "cites", "evidence": ev}]}


class ResearchTests(unittest.TestCase):
    def test_shared_validator_accepts_recorded_research(self):
        self.assertEqual(validate_document(view()), [])

    def test_rejects_claim_of_verification_and_missing_finding_status(self):
        for status in (None, "verified", [], "selected"):
            v = view()
            if status is None:
                del v["elements"][2]["status"]
            else:
                v["elements"][2]["status"] = status
            self.assertTrue(any("status" in e for e in validate_document(v)))

    def test_relationship_has_correct_semantics_and_evidence(self):
        for mutation in ({"kind": "proves"}, {"to": "q"}, {"evidence": []}, {"label": ""}):
            v = view()
            v["edges"][0].update(mutation)
            self.assertTrue(validate_document(v))

    def test_source_cannot_be_an_executable_url_or_invent_a_date_shape(self):
        for mutation in ({"url": "javascript:alert(1)"}, {"accessed": "yesterday"}):
            v = view()
            v["elements"][3].update(mutation)
            self.assertTrue(validate_document(v))

    def test_research_perspective_does_not_mean_code_implementation(self):
        v = view()
        v["comparison"] = {"baseline": "plan", "items": []}
        self.assertTrue(any("only implementation" in e for e in validate_document(v)))
        v = view()
        v["notation"] = "uml.activity"
        self.assertTrue(any("reserved" in e for e in validate_document(v)))


if __name__ == "__main__":
    unittest.main()
