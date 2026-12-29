import { ContentRating, type ExtensionInfo, SourceIntents } from "@paperback/types";

// Raise the version with every change: Paperback only offers an update when it's higher.
export default {
  name: "Log Notes",
  description: "Logs the manga chapters you read. Needs a key from Log Notes, under Settings, Paperback.",
  version: "1.2.3",
  icon: "icon.png",
  language: "en",
  contentRating: ContentRating.EVERYONE,
  badges: [{ label: "Tracker", textColor: "#4A3A7A", backgroundColor: "#E9E4F4" }],
  capabilities: [SourceIntents.SEARCH_RESULT_PROVIDING, SourceIntents.PROGRESS_PROVIDING, SourceIntents.MANAGED_COLLECTION_PROVIDING, SourceIntents.SETTINGS_FORM_PROVIDING],
  developers: [{ name: "Log Notes", website: "https://joshuamp3.github.io/Log-Notes/" }],
} satisfies ExtensionInfo;
