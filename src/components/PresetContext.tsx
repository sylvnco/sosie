"use client";

import { createContext, useContext } from "react";
import type { PresetRun } from "@/lib/demo";

/** The demo preset's run while the preset is on screen; null for your own twin. */
export const PresetContext = createContext<PresetRun | null>(null);

export const usePreset = () => useContext(PresetContext);
