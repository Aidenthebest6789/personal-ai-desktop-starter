/* ==========================================================================
   Personal AI - Update Log
   --------------------------------------------------------------------------
   Add new updates on top (newest first). Each entry has:
   - version: string (shown as the header)
   - date: string (shown under the version)
   - tag: "new" if this is the latest update (shows a bold "Most Recent" badge), otherwise leave out or set to null
   - title: short title for the update
   - changes: list of strings, one per bullet point
   ========================================================================== */

const UPDATE_LOG = [

  {
    version: "2.4.5",
    date: "2026-12-08",
    tag: "new",
    title: "Update 2.4.5",
    changes: [
      "Removed OpenAI-compatible provider",
      "Updated default model to llama-3.1-8b-instant",
      "OpenAI-compatible provider replaced with Anthropic (Paid)",
      "Updated model selection to highlight the current model"
    ]
  },
  {
    version: "2.4.4",
    date: "2026-12-08",
    tag: null,
    title: "Update 2.4.4",
    changes: [
      "Added Anthropic provider with Claude models",
      "Model dropdown now matches your selected provider automatically",
      "Provider base URL is set automatically based on your provider",
      "All models are free except Claude (paid)"
    ]
  },
  {
    version: "2.4.3",
    date: "2026-12-07",
    tag: null,
    title: "Update 2.4.3",
    changes: [
      "Added 4–6 digit PIN app lock",
      "Desktop and Start menu shortcuts can now be toggled",
      "Settings now roll back safely if a save fails"
    ]
  },
  {
    version: "2.4.2",
    date: "2026-12-06",
    tag: null,
    title: "Update 2.4.2",
    changes: [
      "Private AI chat with Groq provider",
      "Encrypted API key storage on this PC",
      "Chat history with retention controls"
    ]
  }
];

module.exports = { UPDATE_LOG };
