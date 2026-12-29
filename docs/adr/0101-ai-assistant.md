# ADR 0101: Transcripts and texts written by AI

- Status: accepted
- Date: 2026-12-29

## Context

Writing minutes takes long. A speech model can turn a recording into text, and a language model can write a draft from it. Both make mistakes that read well, and both need what was said in the meeting, often in confidence and in many countries only with everybody's agreement. The files are large: two hours of MP3 are about 115 MB, while an instance takes 512 KB per request by default and common services 25 MB per file.

## Decision

**Bring your own service.** `tingbok:ai-assist` speaks the interface of OpenAI (`chat/completions`, `audio/transcriptions`), which local servers offer too. There is no default service and no special case for a vendor.

**Everything is off until three people have acted.** An administrator adds a service, says whether it may get internal content, and writes a notice about data protection. Whoever manages a meeting type chooses the service, separately for texts, for internal content and for recordings. An editor then asks for each single thing. The settings are read again before every request, so nothing goes out after somebody has switched it off. A changed address makes a new service, which no meeting type has allowed yet.

**A recording counts as internal** (owner decision), because nobody can know beforehand what is said in it. Only a service for internal content gets one. Whoever uploads it confirms each time that everybody present agreed, and this stays in the audit log. For suggestions, the notice is confirmed once, and again after it changes.

**The transcript is never part of the protocol** (owner decision). It stands beside the editor, for those who may edit the protocol. The minute taker asks for a text for one agenda item at a time.

**The language model suggests once where each agenda item begins, and people correct it** (owner decision). Each request then holds only the passage of its item, in portions of a few pages, so a small local model can do it, and people can check what a text was written from.

**An accepted text is a block `ai-text` until somebody has checked it** (owner decision). A lint rule makes an unchecked block an error, which blocks publishing. "Checked" replaces the block by its content. The mark is in the Markdown, so it survives an export or another editor. Text of a model is escaped before it becomes such a block: it can hold paragraphs and lists, but no heading, block, image or HTML, and a link always shows its address.

**The browser cuts the recording** (owner decision) with Mediabunny into parts of ten minutes, compressed for speech, and uploads each in pieces of 400 KB. The full recording never reaches the server, no limit has to be raised, and an upload goes on where it stopped.

**Data is kept as short as possible** (owner decision). A part is deleted once it is heard, the transcript and the suggestions when the protocol is published, and everything after 30 days. No setting makes this longer. The export of the instance leaves transcripts and suggestions out, because a copy there would outlive them.

**Work for a service is a row, not a request that waits.** A job claims it, asks the service, and stores the answer and the end of the work in one transaction. Of two instances one makes each request. An answer that is lost is asked for again, up to five times.

Alternatives that were rejected by the owner:

- *The transcript in the protocol*: every spoken word would be in its history.
- *Only a warning for unchecked texts*: published minutes could hold sentences nobody has read.
- *Cutting on the server with ffmpeg*: the image grows, and operators have to allow large uploads.
- *A setting to keep recordings longer*: more personal data stays around than the minutes need.

## Consequences

- The plugin depends on no other plugin. The plan named `builtin:meetings` and `builtin:attendance`, but the agenda comes from the protocol itself, and the names of those present are not sent.
- A recording made by a browser without support for compression, or on a page without `https`, is uploaded in parts of about 19 MB, not 2.
- Models that return no times get estimated ones: a passage lies where its share of the text is.
- Whatever a service keeps is outside Tingbok's control. The guide says so, and that the notice should tell it.
- The tests use a stand-in for the service. By hand, the plugin's code was tried with Ollama 0.34.4 (models of 1.7 and 4 billion parameters) and Speaches with Whisper base, in English, German and French. The wording of the requests comes from that. Small models still miss agenda items or answer in English, which the guide says. No paid service was tried.
- Cutting was tried by hand with MP3, M4A, WAV and WebM in Chromium 161, Firefox 162 and WebKit 27.2: each compresses. Safari itself was not tried.
