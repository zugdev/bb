export const forkCalls: ReadonlySet<string> = new Set([
  "app.slots.experimental_threadComposerOverlay",
  "app.slots.experimental_threadHeaderLeading",
  "app.slots.experimental_threadHeaderTrailing",
  "app.slots.experimental_threadSearchMode",
  "bb.sdk.hosts.experimental_listProviderSessions",
  "bb.sdk.projects.clearDefaultExecutionOptions",
  "bb.sdk.projects.setDefaultExecutionOptions",
  "bb.sdk.threads.experimental_importProviderSession",
  "bb.sdk.threads.experimental_snooze",
  "bb.sdk.threads.unsendMessage",
]);

export const forkTypes: ReadonlySet<string> = new Set([
  "ExperimentalAddProject",
  "ExperimentalHapticKind",
  "ExperimentalHomepageSectionInfo",
  "ExperimentalOwnTab",
  "ExperimentalOwnTabPane",
  "ExperimentalOwnTabTarget",
  "ExperimentalProjectPickerProps",
  "ExperimentalProviderSessionStep",
  "ExperimentalProviderSessionSummary",
  "ExperimentalProviderSessionTurn",
  "ExperimentalSessionsListResult",
  "ExperimentalSessionsReadResult",
  "ExperimentalThreadComposerOverlayProps",
  "ExperimentalThreadHeaderLeadingProps",
  "ExperimentalThreadHeaderTrailingProps",
  "ExperimentalThreadSearch",
  "ExperimentalThreadSearchModeSearch",
]);

export const forkFields: ReadonlySet<string> = new Set([
  "experimental_buttonContent",
  "experimental_clientId",
  "experimental_color",
  "experimental_gitRemoteUrl",
  "experimental_headerLead",
  "experimental_inPane",
  "experimental_lifecycles",
  "experimental_mode",
  "experimental_placement",
  "experimental_replace",
  "experimental_setProjectId",
  "experimental_stacked",
  "experimental_tab",
]);

export const forkAppExports: ReadonlySet<string> = new Set([
  "experimental_HomepageSection",
  "experimental_ProjectPicker",
  "experimental_haptic",
  "experimental_useAddProject",
  "experimental_useHomepageSections",
  "experimental_useOwnTab",
  "experimental_useThreadSearch",
]);
