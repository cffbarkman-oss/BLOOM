"""One fixed no-tool Responses request; raw response/key never persisted."""
import json
import ssl
import urllib.error
import urllib.request


class RejectRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError('Identity redirect refused')


def request(common, secret, transport=None):
    value = common.token_bytes(secret)
    body = common.request_body()
    req = urllib.request.Request(common.ENDPOINT, data=body, method='POST',
        headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + value.decode('ascii')})
    if transport is None:
        context = ssl.create_default_context()
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), RejectRedirect(),
                                             urllib.request.HTTPSHandler(context=context))
        transport = opener.open
    # No automatic retry, alternate endpoint, proxy environment or model budget.
    # Any interrupted/uncertain billed attempt remains recorded, never replayed.
    with transport(req) as response:
        status = response.status
        raw = response.read(1048577)
        common.require(len(raw) <= 1048576 and value not in raw, 'Identity response oversized or credential echo')
        parsed = json.loads(raw)
    return status, parsed
