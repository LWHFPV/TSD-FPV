import io
import pathlib
import tempfile
import unittest
import zipfile
from inspect_download import inspect_download

FIELDS = [
    "발생관리기관코드", "지역X좌표", "지역Y좌표", "국가지점번호", "PNU코드",
    "법정동코드", "발생경급수치", "고사목구분", "감염목구분", "조사일자", "방제완료여부",
]
HEADER = ",".join(FIELDS) + "\n"
ROW = "A,450000,210000,1234567890,4115010100100010000,41150101,20,유,유,20230102,아니오"
class TestDownloadInspection(unittest.TestCase):
    def check_file(self, data, suffix=".bin"):
        with tempfile.TemporaryDirectory() as tmp:
            p = pathlib.Path(tmp) / ("source" + suffix)
            p.write_bytes(data)
            return inspect_download(p)

    def test_plain_extensionless(self):
        r = self.check_file((HEADER).encode("utf-8-sig"))
        self.assertTrue(r["schemaVerified"])
        self.assertEqual(r["container"], "plain")
        self.assertEqual(r["rowCount"], 0)
        self.assertTrue(r["rowAuditComplete"])

    def test_cp949(self):
        r = self.check_file((HEADER + ROW + "\n").encode("cp949"))
        self.assertEqual(r["encodingCandidate"], "cp949")
        self.assertEqual(r["rowCount"], 1)
        self.assertEqual(r["surveyDateRange"]["min"], "2023-01-02")

    def test_zip(self):
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("nested/data.csv", (HEADER + ROW + "\n").encode("utf-8"))
        r = self.check_file(b.getvalue(), ".zip")
        self.assertEqual(r["container"], "zip")
        self.assertTrue(r["schemaVerified"])
        self.assertTrue(r["rowAuditComplete"])
        self.assertEqual(r["rowCount"], 1)

    def test_exact_duplicate_rows_counted_without_exporting_rows(self):
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("a.csv", (HEADER + ROW + "\n" + ROW + "\n").encode("utf-8"))
            z.writestr("b.csv", (HEADER + ROW + "\n").encode("utf-8"))
        r = self.check_file(b.getvalue(), ".zip")
        self.assertEqual(r["rowCount"], 3)
        self.assertEqual(r["exactDuplicateRows"], 2)
        self.assertEqual(r["duplicateAuditStatus"], "exact_row_hash_checked_archive_wide")
        self.assertIn("duplicateScope", r)
        self.assertNotIn("exactDuplicateRows", r["members"][1])

    def test_missing_coordinates_and_invalid_date_are_counted(self):
        rows = [
            "A,,210000,1234567890,4115010100100010000,41150101,20,유,유,not-a-date,아니오",
            "A,450000,broken,1234567890,4115010100100010000,41150101,20,유,유,,아니오",
        ]
        r = self.check_file((HEADER + "\n".join(rows) + "\n").encode("utf-8"))
        self.assertEqual(r["missingCoordinateRows"], 1)
        self.assertEqual(r["invalidCoordinateRows"], 1)
        self.assertEqual(r["invalidSurveyDateRows"], 1)
        self.assertEqual(r["missingSurveyDateRows"], 1)

    def test_mixed_schemas_not_complete(self):
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w") as z:
            z.writestr("a.csv", (HEADER + ROW + "\n").encode())
            z.writestr("b.csv", b"code,name\n1,x\n")
        r = self.check_file(b.getvalue(), ".zip")
        self.assertEqual(r["matchedCsvCount"], 1)
        self.assertFalse(r["allCsvSchemasVerified"])
        self.assertFalse(r["rowAuditComplete"])
        self.assertFalse(r["coverageComplete"])

    def test_no_matching_schema(self):
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w") as z:
            z.writestr("a.csv", b"code,name\n1,x\n")
        r = self.check_file(b.getvalue(), ".zip")
        self.assertFalse(r["schemaVerified"])

    def test_html_rejected(self):
        r = self.check_file(b"<html>not a CSV</html>")
        self.assertFalse(r["schemaVerified"])
        self.assertFalse(r["rowAuditComplete"])

if __name__ == "__main__":
    unittest.main()
