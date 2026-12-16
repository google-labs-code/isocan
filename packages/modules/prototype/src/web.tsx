/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { ComponentType } from "react";
import type { InspectorFacts, WebModule } from "@isocan/core";
import {
  PROTOTYPE_PROPS,
  isMultiFilePrototypeItem,
  isPrototypeTier,
  prototypeModule,
} from "./core.ts";

/**
 * Prototype inspector panel (cleaned up per OS1 ADR 0365: retired standalone
 * one-click Rebuild / tier-escalation button in favor of prompt/chat steering).
 */
export function PrototypeInspector({ item }: InspectorFacts) {
  const tierRaw = item.properties[PROTOTYPE_PROPS.tier];
  const prompt = item.properties[PROTOTYPE_PROPS.prompt];
  const multiFile = isMultiFilePrototypeItem(item);
  const sourcePath = item.properties[PROTOTYPE_PROPS.sourcePath] || item.properties["workbench.workspace"];

  if (!tierRaw && !multiFile) return null;
  const tier = isPrototypeTier(tierRaw) ? tierRaw : "quick";

  return (
    <section className="prototype-inspector" aria-label="Prototype details">
      <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px" }}>
        <div>
          <span
            className="prototype-tier-badge"
            style={{
              display: "inline-block",
              padding: "2px 6px",
              borderRadius: "4px",
              border: "1px solid currentColor",
              fontWeight: 600,
              textTransform: "uppercase",
              fontSize: "10px",
            }}
          >
            {tier}
          </span>
        </div>
        {prompt ? <p style={{ margin: 0, opacity: 0.8 }}>{prompt}</p> : null}
        {sourcePath ? (
          <p style={{ margin: 0, opacity: 0.75, fontFamily: "monospace", fontSize: "11px" }}>
            Source: {sourcePath}
          </p>
        ) : null}
      </div>
    </section>
  );
}

export const prototypeWeb: WebModule<never, never, ComponentType<InspectorFacts>> = {
  core: prototypeModule,
  inspectors: [
    {
      kinds: ["screen"],
      matches: (item) => Boolean(item.properties[PROTOTYPE_PROPS.tier] || isMultiFilePrototypeItem(item)),
      label: "Prototype",
      component: PrototypeInspector,
    },
  ],
};

export default prototypeWeb;
