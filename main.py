"""
GestureDrive Main Launcher
Starts the local HTTP server, opens the browser to GestureDrive,
and can optionally launch the desktop gesture controller.
"""
import sys
import os
import webbrowser
import http.server
from functools import partial
import subprocess

PORT = 8000
HOST = "127.0.0.1"

def run_server(root_dir):
    handler = partial(http.server.SimpleHTTPRequestHandler, directory=root_dir)
    # Bind first so the browser can connect as soon as it opens.
    for port in range(PORT, PORT + 51):
        try:
            server = http.server.ThreadingHTTPServer((HOST, port), handler)
            break
        except OSError:
            if port == PORT + 50:
                raise
    with server:
        url = f"http://{HOST}:{port}/"
        print(f"[GestureDrive] Game server running at {url}", flush=True)
        print("[GestureDrive] Press Ctrl+C in this terminal to stop the server.", flush=True)
        webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\n[GestureDrive] Server shutting down.")


def launch_desktop_controller(root_dir):
    script_path = os.path.join(root_dir, "desktop-controller", "gesture_controller.py")
    if os.path.exists(script_path):
        print("[GestureDrive] Launching Desktop Gesture Controller...")
        try:
            subprocess.Popen([sys.executable, script_path])
        except Exception as e:
            print(f"[GestureDrive] Warning: Could not start desktop controller: {e}")
    else:
        print(f"[GestureDrive] Desktop controller not found at {script_path}")

def main():
    root_dir = os.path.dirname(os.path.abspath(__file__))
    start_controller = "--controller" in sys.argv or "--all" in sys.argv

    if start_controller:
        launch_desktop_controller(root_dir)

    print("==================================================")
    print("           GestureDrive Arcade Racing              ")
    print("==================================================")
    run_server(root_dir)


if __name__ == "__main__":
    main()
