---
name: marketing
description: Get paying customers for the user's product, or people who want it if it is not on sale yet. Sets up and runs xcmo, an AI marketing employee that plans the channels (AI search and SEO, cold email, social media and short video), has the user approve the plan once, then does the work. Use when the user wants marketing, traffic, sign-ups or customers for their own product, or mentions xcmo. Not for writing a single piece of copy.
---

# Marketing with xcmo

xcmo is a program on the user's own computer. It keeps the marketing plan, the log, the limits and the approvals, and tells you what is due. You do the thinking and the writing. Talk to the user in their own language.

## 1. See whether it is installed

On a Mac run `command -v xcmo || ls ~/.local/bin/xcmo`, on Windows `ls ~/.local/bin/xcmo.exe`. If it is there, go to step 3. When the shell does not find `xcmo` by name, use that full path in the commands below.

## 2. Install it

1. It runs on a Mac with Apple silicon and macOS 14.4 or later (`uname -sm` says `Darwin arm64`, `sw_vers -productVersion` the version), and on Windows 11 (`powershell -NoProfile -c "[Environment]::OSVersion.Version.Build"` says 22000 or higher). On anything else, say it does not run there, give them https://xcmo.ai/app to see an example, and stop.
2. Tell the user, in a few lines, before you install anything:
   - what xcmo will do for this product;
   - that it is a paid product from the publisher of this plugin: signing up, the plan and approving it are free, and a subscription starts when it is time to send (prices: https://xcmo.ai/pricing);
   - that it downloads the xcmo app from xcmo.ai (into Applications on a Mac, into their user folder on Windows), without an administrator password.
3. When they say yes, run the one for their computer and do what it prints:
   - Mac: `curl -fsSL https://xcmo.ai/install.sh | sh`
   - Windows: `powershell -NoProfile -ExecutionPolicy Bypass -c "irm https://xcmo.ai/install.ps1 | iex"`

Signing in, paying and agreeing to anything are the user's to do. Give them the link and wait.

## 3. Start

Work in the folder of the product. If you are in the home folder, or cannot tell which product this is, ask.

- There is an `xcmo` folder in it: run `xcmo todo` and do what it says.
- There is none: run `xcmo init` and do what it prints. It has you read their website first, tell them one thing you found, ask three questions at most, and write the plan.

## 4. After that

- xcmo is its own manual: `xcmo guide`. What it says goes before this file.
- Only the user approves. Never approve for them, and never look for a way around something xcmo has stopped.
- `xcmo update` brings the newest version.
