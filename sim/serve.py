#!/usr/bin/env python3
"""
Opens the simulator to a phone on the same Wi-Fi:

    python sim/serve.py

Browsers only let a page read the motion sensors over HTTPS, so this makes a certificate
for the occasion. Nobody signed it, and the phone will say so once: go on to the site.
Needs the `openssl` command. If `qrencode` is there too, the address comes as a QR code.
"""

import argparse
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = {"sim", "shared", "controller", "drone"}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        parts = [part for part in unquote(urlsplit(self.path).path).split("/") if part]
        if not parts:
            self.send_response(302)
            self.send_header("Location", "/sim/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None
        if parts[0] not in PUBLIC or any(part.startswith(".") for part in parts):
            self.send_error(404)
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        # Phones hang up on purpose while they ask about the certificate.
        if not isinstance(sys.exc_info()[1], (OSError, ssl.SSLError)):
            super().handle_error(request, client_address)


def lan_address():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.connect(("192.0.2.1", 9))  # picks the route; a UDP connect sends nothing
        return probe.getsockname()[0]


def certificate(host):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    with tempfile.TemporaryDirectory() as folder:
        cert, key = f"{folder}/cert.pem", f"{folder}/key.pem"
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
             "-days", "30", "-subj", "/CN=AeroGlove simulator", "-addext", f"subjectAltName=IP:{host}",
             "-addext", "extendedKeyUsage=serverAuth", "-keyout", key, "-out", cert],
            check=True, capture_output=True)
        context.load_cert_chain(cert, key)
    return context


def main():
    parser = argparse.ArgumentParser(description="Serve the simulator to a phone on the same Wi-Fi.")
    parser.add_argument("--host", help="address of this computer on the network (default: found automatically)")
    parser.add_argument("--port", type=int, default=8443)
    args = parser.parse_args()

    if not shutil.which("openssl"):
        sys.exit("The openssl command is needed to make the certificate.")
    try:
        host = args.host or lan_address()
        server = Server((host, args.port), Handler)
    except OSError as error:
        sys.exit(f"Could not open port {args.port} on the network: {error}")
    # The handshake waits for the thread of each connection, or one idle phone blocks all.
    server.socket = certificate(host).wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)

    url = f"https://{host}:{args.port}/"
    if shutil.which("qrencode"):
        subprocess.run(["qrencode", "-t", "ANSIUTF8", "-m", "2", url])
    print(f"{url}\n\nOpen it on the phone, on the same Wi-Fi, and accept the certificate warning.", flush=True)
    print("Does not load? Allow this port in the computer's firewall. Ctrl+C stops.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
