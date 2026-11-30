"""공개 서버의 조회 규약과 파일 경계를 검사한다."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend-python"))
from article_http import make_app
from edition_api import SCHEMA


class ArticleHttpTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.database = Path(self.temp.name) / "articles.sqlite3"
        with closing(sqlite3.connect(self.database)) as connection:
            connection.executescript(SCHEMA)
            connection.execute("INSERT INTO editions VALUES (?, ?, ?)", ("2026-11-23", "published", "abc"))
            connection.execute("INSERT INTO editions VALUES (?, ?, ?)", ("2026-11-24", "published", "def"))
            rows = [
                ("a" * 32, "2026-11-23", "national", 0, None, "2026-11-22", "IT매체", "https://example.com/1",
                 "AI 반도체 수출 50% 증가", "요약", "과학·IT", 1, "[]", None),
                ("b" * 32, "2026-11-24", "regions", 0, "서울", "2026-11-23", "서울신문", "https://example.com/2",
                 "서울 지하철 연장", "AI 관제 도입", "사회", 0, "[]", None),
                ("c" * 32, "2026-11-24", "national", 1, None, "2026-11-23", "경제지", "https://example.com/3",
                 "금리 동결", "기준금리 유지", "경제", 1, "[]", None),
            ]
            connection.executemany("INSERT INTO articles VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", rows)
            connection.commit()
        self.app = make_app(self.database)

    def request(self, path, method="GET", query=""):
        response = {}

        def capture(status, headers):
            response["status"] = int(status.split()[0])
            response["headers"] = dict(headers)

        body = self.app({"PATH_INFO": path, "REQUEST_METHOD": method, "QUERY_STRING": query}, capture)
        return response["status"], response["headers"], b"".join(body)

    def test_get_head_and_rewritten_resource_return_same_data(self):
        date = "2026-11-23"
        status, headers, data = self.request("/api/v1/index.json")
        self.assertEqual((status, json.loads(data)["editions"][-1]["date"]), (200, date))
        self.assertEqual(headers["Access-Control-Allow-Origin"], "*")
        self.assertEqual(headers["Content-Type"], "application/json; charset=utf-8")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(headers["Cache-Control"], "no-cache")
        self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
        self.assertEqual(self.request("/api/v1/index.json", "HEAD"), (200, headers, b""))
        detail = self.request("/api/v1/editions/" + date + ".json")
        self.assertEqual(detail, self.request("/api/articles", query="resource=editions%2F" + date + ".json"))
        self.assertEqual([a["id"] for a in json.loads(detail[2])["articles"]], ["a" * 32])

    def test_methods_and_input_formats_return_generic_errors(self):
        for method in ("POST", "PUT", "PATCH", "DELETE", "OPTIONS"):
            status, headers, body = self.request("/api/v1/index.json", method)
            self.assertEqual(status, 405)
            self.assertEqual(headers["Allow"], "GET, HEAD")
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertEqual(set(json.loads(body)), {"error"})
        for path in ("/api/v1/editions/2026-1-1.json", "/api/v1/articles/none.json", "/var/articles.sqlite3"):
            self.assertEqual(self.request(path)[0], 404)
        self.assertEqual(self.request("/api/articles", query="resource=index.json&resource=absent")[0], 404)
        self.assertEqual(self.request("/api/v1/articles/" + "0" * 32 + ".json", "HEAD")[2], b"")
        self.database.unlink()
        status, headers, body = self.request("/api/v1/index.json")
        self.assertEqual(status, 503)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertFalse(self.database.exists())
        self.assertNotIn(str(self.database), body.decode())

    def search(self, query):
        status, headers, body = self.request("/api/v1/articles", query=query)
        return status, json.loads(body)

    def test_search_filters_orders_and_pages(self):
        status, result = self.search("")
        self.assertEqual(status, 200)
        self.assertEqual((result["total"], result["limit"], result["offset"]), (3, 20, 0))
        self.assertEqual([a["id"][0] for a in result["articles"]], ["c", "b", "a"])
        self.assertEqual(self.search("q=AI")[1]["total"], 2)
        self.assertEqual([a["id"][0] for a in self.search("section=regions&region=%EC%84%9C%EC%9A%B8")[1]["articles"]], ["b"])
        self.assertEqual(self.search("date=2026-11-23")[1]["total"], 1)
        paged = self.search("limit=1&offset=1")[1]
        self.assertEqual((paged["total"], [a["id"][0] for a in paged["articles"]]), (3, ["b"]))
        self.assertEqual(self.search("q=50%25")[1]["total"], 1)
        self.assertEqual(self.search("q=%25%25")[1]["total"], 0)
        rewritten = self.request("/api/articles", query="resource=articles&q=AI")
        self.assertEqual(json.loads(rewritten[2])["total"], 2)
        # Vercel이 원래 경로에 재작성 값을 덧붙여 넘기는 경우
        original = self.request("/api/v1/articles", query="q=AI&resource=articles")
        self.assertEqual((original[0], json.loads(original[2])["total"]), (200, 2))

    def test_search_rejects_bad_parameters_with_400(self):
        for query in ("limit=0", "limit=51", "offset=-1", "date=2026-13-01", "section=world", "q=", "q=a&q=b",
                      "unknown=1", "q=" + "가" * 51):
            status, result = self.search(query)
            self.assertEqual(status, 400, query)
            self.assertEqual(set(result), {"error"})

    def test_docs_discovery_schema_and_public_files(self):
        self.assertEqual(self.request("/docs")[1]["Location"], "/api/docs/")
        status, headers, markup = self.request("/api/docs/")
        self.assertEqual(status, 200)
        self.assertIn('id="swagger-ui"', markup.decode())
        self.assertIn("script-src 'self'", headers["Content-Security-Policy"])
        self.assertIn("openapi", json.loads(self.request("/api/openapi.json")[2]))
        self.assertEqual(self.request("/api/docs/LICENSE")[0], 200)
        self.assertEqual(self.request("/api/docs/internal.py")[0], 404)


if __name__ == "__main__":
    unittest.main()
