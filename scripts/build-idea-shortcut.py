#!/usr/bin/env python3
"""Build and sign the iPhone shortcut "New idea": Apple's Dictate Text, POST to save-idea, show the answer.

Dictate Text, not Wispr: on an iPhone without an Action Button, Wispr's action handed back nothing and had no
easy way to stop (Michael's iPhone 14, 2026-12-30). Dictate Text holds the shortcut until he taps to finish.

The ideas token goes inside the file, so the file is secret: mode 600, never in git, never in Discord.
Usage: scripts/build-idea-shortcut.py [folder]   Default: iCloud Drive, "Shortcuts til iPhone".
It never overwrites a file. Move the old one away first.
"""
import os, plistlib, subprocess, sys, tempfile, uuid
from pathlib import Path

HOME = Path.home()
NAME = "New idea"
URL = "https://xwxsrsybllifbivhgojl.supabase.co/functions/v1/save-idea"
FOLDER = HOME / "Library/Mobile Documents/com~apple~CloudDocs/Shortcuts til iPhone"
HOLE = "\ufffc"  # where Shortcuts puts a variable


def text(string, attachments=None):
    value = {"string": string}
    if attachments:
        value["attachmentsByRange"] = attachments
    return {"Value": value, "WFSerializationType": "WFTextTokenString"}


def result(action_id, name):
    return text(HOLE, {"{0, 1}": {"OutputUUID": action_id, "OutputName": name, "Type": "ActionOutput"}})


def fields(pairs):
    items = [{"WFItemType": 0, "WFKey": text(k), "WFValue": v} for k, v in pairs]
    return {"Value": {"WFDictionaryFieldValueItems": items}, "WFSerializationType": "WFDictionaryFieldValue"}


def workflow(token):
    talk, post = (str(uuid.uuid4()).upper() for _ in range(2))
    action = lambda name, **p: {"WFWorkflowActionIdentifier": f"is.workflow.actions.{name}", "WFWorkflowActionParameters": p}
    return {
        "WFWorkflowName": NAME,
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowClientVersion": "2302.0.4",
        "WFWorkflowIcon": {"WFWorkflowIconStartColor": 1440408063, "WFWorkflowIconGlyphNumber": 59511},
        "WFWorkflowImportQuestions": [],
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [],
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowActions": [
            # On Tap: a pause to think must not end it. No language set, so it follows the phone.
            action("dictatetext", UUID=talk, WFDictateTextStopListening="On Tap"),
            action(
                "downloadurl", UUID=post, WFURL=URL, WFHTTPMethod="POST", ShowHeaders=True,
                WFHTTPHeaders=fields([("x-idea-token", text(token))]),
                WFHTTPBodyType="JSON",
                WFJSONValues=fields([("text", result(talk, "Dictated Text"))]),
            ),
            # The endpoint answers "Saved" or "Not saved: ...", and refuses empty text.
            action("notification", WFNotificationActionBody=result(post, "Contents of URL")),
        ],
    }


def main():
    os.umask(0o077)
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else FOLDER
    target = folder / f"{NAME}.shortcut"
    if target.exists():
        sys.exit(f"{target} is already there. Move it away first.")
    token = (HOME / ".config/ideas/token").read_text().strip()
    if not token:
        sys.exit("ideas token is empty")
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        unsigned = Path(tmp) / f"{NAME}.shortcut"
        unsigned.write_bytes(plistlib.dumps(workflow(token), fmt=plistlib.FMT_BINARY))
        signed = Path(tmp) / "signed.shortcut"
        run = subprocess.run(["shortcuts", "sign", "--mode", "anyone", "--input", unsigned, "--output", signed], capture_output=True, text=True)
        if run.returncode or not signed.exists():
            sys.exit(f"signing failed ({run.returncode}): {run.stderr.strip()}")
        with open(target, "xb") as f:
            f.write(signed.read_bytes())
    target.chmod(0o600)
    print(f"signed: {target}")


if __name__ == "__main__":
    main()
