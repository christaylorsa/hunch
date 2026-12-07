"""Builds nothing; starts the production Hunch server (used by .claude/launch.json)."""
import os
import sys

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
os.chdir(root)
os.environ.setdefault("PORT", sys.argv[1] if len(sys.argv) > 1 else "4321")
os.environ["NODE_ENV"] = "production"
# local preview only: email codes shown on screen and a stand-in Google sheet until real keys are added
os.environ.setdefault("DEMO_AUTH", "1")
os.execvp("node", ["node", "server/index.ts"])
