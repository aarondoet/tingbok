---
"tingbok": patch
---

Fixed the public version of a protocol showing text that should be internal. An internal part written as a code fence inside a list item or a block quote, whose following lines are not indented or quoted to match, was cut short, and everything after it was shown publicly. Such a part now runs to the end of the protocol, as the document format says: nothing after it appears in the public version. A part that is closed as intended is unchanged.
