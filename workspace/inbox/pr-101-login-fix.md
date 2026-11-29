# PR #101 — Fix login loop on Safari

Author: priya · Merged: Nov 18

Users on Safari 18 were sent back to the login page after signing in.
Cause: the session cookie was set with SameSite=None but without Secure,
so Safari dropped it. We now set both flags. Also added a test that signs
in with a Safari user agent.