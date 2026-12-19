---
"tingbok": patch
---

Fixed signed-in users being signed out when two requests refreshed their group memberships at the same time under load. A refresh that was slow to finish no longer lets a second refresh reuse the rotating sign-in token. If a refresh is interrupted before it finishes, the sessions end when the group snapshot reaches its maximum age, not on the next request.
