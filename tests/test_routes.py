from __future__ import annotations


def test_pretty_routes_serve_pages(client, seed):
    for path, marker in [
        ("/login", "ClassLock"),
        ("/register", "ClassLock"),
        ("/attend", "ClassLock"),
        ("/student", "ClassLock"),
        ("/lecturer", "ClassLock"),
        ("/lecturer/course", "ClassLock"),
        ("/lecturer/report", "ClassLock"),
        ("/lecturer/session/1", "ClassLock"),
    ]:
        response = client.get(path)
        assert response.status_code == 200, path
        assert marker in response.text


def test_unknown_page_returns_not_found_screen(client):
    response = client.get("/this/does/not/exist")
    assert response.status_code == 404
    assert "text/html" in response.headers["content-type"]


def test_unknown_api_returns_json(client):
    response = client.get("/api/this/does/not/exist")
    assert response.status_code == 404
    assert response.json() == {"code": "NOT_FOUND"}


def test_root_redirects_to_login(client):
    response = client.get("/", follow_redirects=False)
    assert response.status_code == 303
    assert response.headers["location"] == "/login"
