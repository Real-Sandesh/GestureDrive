"""
GestureDrive Main Launcher
Starts the local HTTP server, opens the browser to GestureDrive,
and can optionally launch the desktop gesture controller.
"""
import sys
import os
import webbrowser
import socket
import http.server
import socketserver
import threading
import subprocess

PORT = 8000
HOST = "127.0.0.1"

def is_port_in_use(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex((HOST, port)) == 0

def find_available_port(start_port=8000):
    port = start_port
    while is_port_in_use(port) and port < start_port + 50:
        port += 1
    return port

def run_server(port, root_dir):
    os.chdir(root_dir)
    handler = http.server.SimpleHTTPRequestHandler
    with socketserver.TCPServer((HOST, port), handler) as httpd:
        print(f"[GestureDrive] Game server running at http://{HOST}:{port}/")
        print("[GestureDrive] Press Ctrl+C in this terminal to stop the server.")
        try:
            httpd.serve_forever()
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
    port = find_available_port(PORT)
    url = f"http://{HOST}:{port}/"
    
    start_controller = "--controller" in sys.argv or "--all" in sys.argv

    if start_controller:
        launch_desktop_controller(root_dir)

    print("==================================================")
    print("           GestureDrive Arcade Racing              ")
    print("==================================================")
    print(f"Game URL: {url}")
    print("Opening browser...")
    webbrowser.open(url)
    
    run_server(port, root_dir)

if __name__ == "__main__":
    main()
