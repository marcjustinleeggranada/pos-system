"""Vercel entry point. vercel.json rewrites every path here; Flask routes /health and /validate."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import app  # noqa: E402,F401
