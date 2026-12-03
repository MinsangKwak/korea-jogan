"""기사 문서가 실제 읽기 경로와 같은 계약과 자산을 가리키는지 확인한다."""
import base64
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest


API = Path(__file__).resolve().parents[3] / "backend-python" / "public/api"


class DocsAssetParser(HTMLParser):
    def __init__(self, content):
        super().__init__()
        self.assets = {}
        self.feed(content)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "script" or (tag == "link" and a.get("rel") == "stylesheet"):
            self.assets[a.get("src", a.get("href"))] = a.get("integrity")


class ApiDocumentationTest(unittest.TestCase):
    def test_contract_and_known_request_examples(self):
        spec = json.loads((API / "openapi.json").read_text(encoding="utf-8"))
        self.assertEqual(spec["servers"][0]["url"], "/api/v1")
        self.assertEqual(set(spec["paths"]), {"/articles", "/index.json", "/editions/{date}.json", "/articles/{id}.json"})
        for key in ("contact", "license"):
            self.assertIn(key, spec["info"])
        for path, methods in spec["paths"].items():
            self.assertEqual(set(methods), {"get"})
            responses = methods["get"]["responses"]
            success = responses["200"]["content"]["application/json"]["schema"]
            self.assertIn(success["$ref"].split("/")[-1], spec["components"]["schemas"])
            for code, response in responses.items():
                if code != "200":
                    self.assertEqual(response["content"]["application/json"]["schema"]["$ref"], "#/components/schemas/Error")
            self.assertIn("503", responses)
            if path == "/articles":
                self.assertEqual(methods["get"]["x-runtime"], "server")
                self.assertIn("400", responses)
                names = {p["name"] for p in methods["get"]["parameters"]}
                self.assertEqual(names, {"date", "section", "region", "q", "limit", "offset"})
            elif path != "/index.json":
                parameter = methods["get"]["parameters"][0]
                self.assertIn("{" + parameter["name"] + "}", path)
                self.assertTrue(parameter["required"])
                self.assertIn("404", methods["get"]["responses"])

    def test_static_site_spec_drops_server_only_search(self):
        sys.path.insert(0, str(API.parents[1] / "pipeline/build"))
        import build_pages
        with TemporaryDirectory() as tmp:
            target = Path(tmp) / "openapi.json"
            build_pages.write_static_spec(API / "openapi.json", target)
            spec = json.loads(target.read_text(encoding="utf-8"))
        self.assertEqual(set(spec["paths"]), {"/index.json", "/editions/{date}.json", "/articles/{id}.json"})
        self.assertEqual([tag["name"] for tag in spec["tags"]], ["기사 조회"])

    def test_vendor_assets_are_local_and_match_integrity_in_the_html(self):
        tags = DocsAssetParser((API / "docs/index.html").read_text(encoding="utf-8"))
        for path, integrity in tags.assets.items():
            self.assertTrue(path.startswith("/api/docs/"), path)
            file = API / path.removeprefix("/api/")
            self.assertTrue(file.is_file())
            if file.name.startswith("swagger-ui"):
                actual = base64.b64encode(hashlib.sha384(file.read_bytes()).digest()).decode()
                self.assertEqual(integrity, "sha384-" + actual)


if __name__ == "__main__":
    unittest.main()
