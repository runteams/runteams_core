"""RunTeams Relay v1 desktop transport and end-to-end message framing."""
import base64
import hashlib
import json
import secrets
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4


class RelayError(RuntimeError):
    def __init__(self, status, code):
        self.status, self.code = status, code
        super().__init__(code)


def validate_origin(value):
    parsed = urlsplit(value or '')
    if (not parsed.hostname or parsed.username or parsed.password or parsed.path not in ('', '/')
            or parsed.query or parsed.fragment
            or not (parsed.scheme == 'https' or parsed.scheme == 'http' and parsed.hostname == '127.0.0.1')):
        raise ValueError('移动中转地址无效。')
    return value.rstrip('/')


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Relay:
    def __init__(self, origin):
        self.origin = validate_origin(origin)
        self.opener = build_opener(_NoRedirect())

    def request(self, method, state, path='', value=None):
        raw = self._request(method, state, path,
                            None if value is None else json.dumps(value, separators=(',', ':')).encode(),
                            'application/json')
        return json.loads(raw) if raw else None

    def put_file_part(self, state, path, data):
        return self._request('PUT', state, path, data, 'application/octet-stream')

    def _request(self, method, state, path, body, content_type):
        request = Request(
            f'{self.origin}/v1/links/{state["link"]}{path}',
            body, {'Authorization': 'Bearer ' + state['desktop'], 'Content-Type': content_type},
            method=method,
        )
        try:
            with self.opener.open(request, timeout=5) as response:
                raw = response.read(2**21 + 1)
                if len(raw) > 2**21:
                    raise RelayError(502, 'relay_response_too_large')
                return raw
        except HTTPError as exc:
            with exc:
                try:
                    error = json.loads(exc.read(1024)).get('error')
                except (ValueError, AttributeError):
                    error = None
                raise RelayError(exc.code, error if isinstance(error, str) else 'relay_request_failed') from None
        except URLError as exc:
            raise RelayError(503, 'relay_unavailable') from exc

    def create(self):
        state = {'link': str(uuid4()), 'desktop': secrets.token_urlsafe(32),
                 'key': secrets.token_urlsafe(32), 'origin': self.origin}
        invite = secrets.token_bytes(32)
        self.request('PUT', state, value={'invite_sha256': hashlib.sha256(invite).hexdigest()})
        code = base64.urlsafe_b64encode(json.dumps({
            'origin': self.origin, 'link': state['link'], 'key': state['key'],
            'invite': base64.urlsafe_b64encode(invite).decode().rstrip('='),
        }, separators=(',', ':')).encode()).decode().rstrip('=')
        return state, 'rt1.' + code


def _cipher(state, purpose, object_id):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    key = base64.urlsafe_b64decode(state['key'] + '=')
    aad = f'runteams-relay/v1\n{state["link"]}\n{purpose}\n{object_id}'.encode()
    return AESGCM(key), aad


def seal(state, purpose, object_id, value):
    body = json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
    return base64.b64encode(seal_bytes(state, purpose, object_id, body)).decode()


def seal_bytes(state, purpose, object_id, body):
    cipher, aad = _cipher(state, purpose, object_id)
    nonce = secrets.token_bytes(12)
    return nonce + cipher.encrypt(nonce, body, aad)


def open_envelope(state, purpose, object_id, envelope):
    cipher, aad = _cipher(state, purpose, object_id)
    raw = base64.b64decode(envelope, validate=True)
    return json.loads(cipher.decrypt(raw[:12], raw[12:], aad))


def save_state(path, value):
    import os
    import tempfile

    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    file = tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False)
    try:
        with file:
            json.dump(value, file, ensure_ascii=False)
            file.flush()
            os.fsync(file.fileno())
        os.replace(file.name, path)
    finally:
        if os.path.exists(file.name):
            os.unlink(file.name)


def pairing_image(code):
    import io
    import qrcode

    with io.BytesIO() as target:
        qrcode.make(code, box_size=6, border=4).save(target, format='PNG')
        return 'data:image/png;base64,' + base64.b64encode(target.getvalue()).decode()
