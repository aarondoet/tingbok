---
"@tingbok/plugin-ai-assist": minor
---

Added the AI assistant plugin: it turns the recording of a meeting into a transcript beside the editor, and suggests a text for an agenda item from the transcript or from the notes. A suggested text enters the protocol as a marked block, and the protocol cannot be published before somebody has checked it. It works with any service that has the interface of OpenAI, also with one on your own server such as Ollama or Whisper. Everything is off until administrators add a service and write a notice about data protection, and until a meeting type allows it, separately for public and internal content. Whoever uploads a recording confirms that everybody present agreed. Recordings are deleted once they are transcribed, and transcripts when the protocol is published, after 30 days at the latest. For a service on a private address, the operator sets `AI_ASSIST_ALLOW_PRIVATE`.
