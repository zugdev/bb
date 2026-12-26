import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

export default function talk(bb: BbPluginApi) {
  bb.settings.define({
    pauseSeconds: {
      type: "number",
      label: "Pause that ends your turn",
      description:
        "Seconds of silence before Talk sends what you said. Raise it if it cuts you off.",
      experimental_schema: z.number().min(0.5).max(10),
      default: 1.5,
    },
    speechRate: {
      type: "number",
      label: "Speaking speed",
      description: "1 is the normal speed of the device's voice.",
      experimental_schema: z.number().min(0.5).max(2),
      default: 1,
    },
  });
}
