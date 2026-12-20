/**
 * MEVO Script v1.0 — Script Storage, Version History & Legacy Migration
 * 
 * Manages persistence of custom indicators in localStorage ('mevo_script_library_v1'),
 * version snapshots, favorites, import/export, and non-destructive migration of
 * legacy 'mevo_custom_scripts' presets into runnable MEVO Script indicators.
 */

import { STARTER_SCRIPTS } from './mevoscript/examples';
import type { SavedScriptRecord } from './mevoscript/types';

export const SCRIPT_LIBRARY_STORAGE_KEY = 'mevo_script_library_v1';
export const LEGACY_CUSTOM_SCRIPTS_KEY = 'mevo_custom_scripts';

export interface LegacyCustomScriptPreset {
  name: string;
  base: string; // 'ema' | 'sma' | 'rsi' | 'vwap' | 'bb' | 'macd'
  period: number;
  color: string;
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export class ScriptLibraryRepository {
  private readonly storage: Storage | null;

  constructor(storage: Storage | null = getStorage()) {
    this.storage = storage;
  }

  public loadScripts(): SavedScriptRecord[] {
    if (!this.storage) return [...STARTER_SCRIPTS];

    try {
      const raw = this.storage.getItem(SCRIPT_LIBRARY_STORAGE_KEY);
      let scripts: SavedScriptRecord[] = [];

      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          scripts = parsed;
        }
      }

      // If library is uninitialized or missing starters, ensure starter scripts exist
      if (scripts.length === 0) {
        scripts = [...STARTER_SCRIPTS];
        this.saveAll(scripts);
      } else {
        // Ensure any missing starter scripts are included
        const existingIds = new Set(scripts.map((s) => s.id));
        let addedStarters = false;
        for (const starter of STARTER_SCRIPTS) {
          if (!existingIds.has(starter.id)) {
            scripts.push(starter);
            addedStarters = true;
          }
        }
        if (addedStarters) {
          this.saveAll(scripts);
        }
      }

      // Check and migrate legacy 'mevo_custom_scripts' without mutating the legacy key
      const migrated = this.migrateLegacyPresets(scripts);
      if (migrated.length !== scripts.length) {
        scripts = migrated;
        this.saveAll(scripts);
      }

      return scripts;
    } catch {
      return [...STARTER_SCRIPTS];
    }
  }

  public getScript(id: string): SavedScriptRecord | null {
    const scripts = this.loadScripts();
    return scripts.find((s) => s.id === id) || null;
  }

  public saveScript(script: SavedScriptRecord): SavedScriptRecord {
    const scripts = this.loadScripts();
    const idx = scripts.findIndex((s) => s.id === script.id);
    const now = new Date().toISOString();

    const history = Array.isArray(script.history) ? [...script.history] : [];

    // Push new snapshot to history if source changed
    const lastSnapshot = history[history.length - 1];
    if (!lastSnapshot || lastSnapshot.source !== script.source) {
      history.push({
        version: script.version,
        source: script.source,
        updatedAt: now,
      });
      // Cap history at 20 versions
      if (history.length > 20) {
        history.shift();
      }
    }

    const updated: SavedScriptRecord = {
      ...script,
      version: script.version + 1,
      updatedAt: now,
      history,
    };

    if (idx >= 0) {
      scripts[idx] = updated;
    } else {
      scripts.unshift(updated);
    }

    this.saveAll(scripts);
    return updated;
  }

  public createScript(
    name = 'My Indicator',
    description = 'Custom technical indicator created with MEVO Script Studio',
    overlay = false,
    initialSource?: string
  ): SavedScriptRecord {
    const now = new Date().toISOString();
    const id = `user_script_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    const defaultSource = initialSource || `//@version=1
indicator("${name}", overlay = ${overlay}, shorttitle = "${name.slice(0, 10)}")

len = input.int(14, "Length", min = 1, max = 200)

// Calculate indicator value
val = ${overlay ? 'ta.ema(close, len)' : 'ta.rsi(close, len)'}

// Plot indicator series
plot(val, "${name}", color = ${overlay ? 'color.teal' : 'color.blue'}, linewidth = 2)
`;

    const record: SavedScriptRecord = {
      id,
      name,
      description,
      category: overlay ? 'Trend' : 'Momentum',
      folder: 'My Scripts',
      version: 1,
      langVersion: '1.0',
      overlay,
      isStarter: false,
      isFavorite: false,
      createdAt: now,
      updatedAt: now,
      inputs: { len: 14 },
      source: defaultSource,
      history: [
        {
          version: 1,
          source: defaultSource,
          updatedAt: now,
          note: 'Initial creation',
        },
      ],
    };

    const scripts = this.loadScripts();
    scripts.unshift(record);
    this.saveAll(scripts);
    return record;
  }

  public duplicateScript(id: string): SavedScriptRecord | null {
    const scripts = this.loadScripts();
    const existing = scripts.find((s) => s.id === id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const newId = `user_script_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    const copyName = `${existing.name} (Copy)`;
    const updatedSource = existing.source.replace(
      /indicator\(\s*"([^"]+)"/,
      `indicator("${copyName}"`
    );

    const cloned: SavedScriptRecord = {
      ...existing,
      id: newId,
      name: copyName,
      isStarter: false,
      isFavorite: false,
      folder: 'My Scripts',
      version: 1,
      createdAt: now,
      updatedAt: now,
      source: updatedSource,
      history: [
        {
          version: 1,
          source: updatedSource,
          updatedAt: now,
          note: `Cloned from ${existing.name}`,
        },
      ],
    };

    scripts.unshift(cloned);
    this.saveAll(scripts);
    return cloned;
  }

  public deleteScript(id: string): boolean {
    const scripts = this.loadScripts();
    const target = scripts.find((s) => s.id === id);
    // Don't delete built-in starters, but allow deleting user scripts
    if (!target || target.isStarter) return false;

    const filtered = scripts.filter((s) => s.id !== id);
    this.saveAll(filtered);
    return true;
  }

  public toggleFavorite(id: string): boolean {
    const scripts = this.loadScripts();
    const target = scripts.find((s) => s.id === id);
    if (!target) return false;

    target.isFavorite = !target.isFavorite;
    target.updatedAt = new Date().toISOString();
    this.saveAll(scripts);
    return Boolean(target.isFavorite);
  }

  public restoreScriptVersion(id: string, versionNumber: number): SavedScriptRecord | null {
    const scripts = this.loadScripts();
    const target = scripts.find((s) => s.id === id);
    if (!target || !target.history) return null;

    const snapshot = target.history.find((h) => h.version === versionNumber);
    if (!snapshot) return null;

    return this.saveScript({
      ...target,
      source: snapshot.source,
    });
  }

  // ============================================================
  // JSON Import & Export
  // ============================================================

  public exportScriptToJson(script: SavedScriptRecord): string {
    return JSON.stringify(script, null, 2);
  }

  public exportLibraryToJson(): string {
    const scripts = this.loadScripts();
    return JSON.stringify(
      {
        version: '1.0',
        exportedAt: new Date().toISOString(),
        scripts,
      },
      null,
      2
    );
  }

  public importScriptFromJson(jsonStr: string): {
    success: boolean;
    script?: SavedScriptRecord;
    error?: string;
  } {
    try {
      const parsed = JSON.parse(jsonStr);
      if (!parsed || typeof parsed !== 'object') {
        return { success: false, error: 'Invalid JSON format' };
      }
      if (typeof parsed.name !== 'string' || typeof parsed.source !== 'string') {
        return { success: false, error: "Imported script must contain 'name' and 'source' strings." };
      }

      const now = new Date().toISOString();
      const newId = `imported_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

      const imported: SavedScriptRecord = {
        id: newId,
        name: parsed.name.trim() || 'Imported Indicator',
        description: typeof parsed.description === 'string' ? parsed.description : 'Imported script',
        category: typeof parsed.category === 'string' ? parsed.category : 'Custom',
        folder: 'Imported',
        version: 1,
        langVersion: '1.0',
        overlay: Boolean(parsed.overlay),
        isStarter: false,
        isFavorite: false,
        createdAt: now,
        updatedAt: now,
        inputs: parsed.inputs && typeof parsed.inputs === 'object' ? parsed.inputs : {},
        source: parsed.source,
      };

      const scripts = this.loadScripts();
      scripts.unshift(imported);
      this.saveAll(scripts);

      return { success: true, script: imported };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'JSON parse failure',
      };
    }
  }

  // ============================================================
  // Legacy Preset Migration
  // ============================================================

  private migrateLegacyPresets(existingScripts: SavedScriptRecord[]): SavedScriptRecord[] {
    if (!this.storage) return existingScripts;
    try {
      const legacyRaw = this.storage.getItem(LEGACY_CUSTOM_SCRIPTS_KEY);
      if (!legacyRaw) return existingScripts;

      const presets = JSON.parse(legacyRaw) as LegacyCustomScriptPreset[];
      if (!Array.isArray(presets) || presets.length === 0) return existingScripts;

      const out = [...existingScripts];
      const existingNames = new Set(existingScripts.map((s) => s.name.toLowerCase()));

      for (let i = 0; i < presets.length; i++) {
        const p = presets[i];
        if (!p || typeof p.name !== 'string') continue;

        const nameKey = p.name.trim().toLowerCase();
        if (existingNames.has(nameKey)) continue;

        const base = (p.base || 'ema').toLowerCase();
        const period = Number(p.period) || 20;
        const color = p.color || '#2563EB';
        const isOverlay = base !== 'rsi' && base !== 'macd' && base !== 'obv';

        let source = '';
        if (base === 'ema') {
          source = `//@version=1
indicator("${p.name}", overlay = true, shorttitle = "${p.name.slice(0, 10)}")

len = input.int(${period}, "Period", min = 1, max = 500)
val = ta.ema(close, len)
plot(val, "${p.name}", color = "${color}", linewidth = 2)
`;
        } else if (base === 'sma') {
          source = `//@version=1
indicator("${p.name}", overlay = true, shorttitle = "${p.name.slice(0, 10)}")

len = input.int(${period}, "Period", min = 1, max = 500)
val = ta.sma(close, len)
plot(val, "${p.name}", color = "${color}", linewidth = 2)
`;
        } else if (base === 'rsi') {
          source = `//@version=1
indicator("${p.name}", overlay = false, shorttitle = "${p.name.slice(0, 10)}")

len = input.int(${period}, "RSI Period", min = 1, max = 100)
val = ta.rsi(close, len)

hline(70, "Overbought", color = color.red, linestyle = hline.style_dashed)
hline(30, "Oversold", color = color.teal, linestyle = hline.style_dashed)

plot(val, "${p.name}", color = "${color}", linewidth = 2)
`;
        } else if (base === 'vwap') {
          source = `//@version=1
indicator("${p.name}", overlay = true, shorttitle = "${p.name.slice(0, 10)}")

val = ta.vwap()
plot(val, "${p.name}", color = "${color}", linewidth = 2)
`;
        } else if (base === 'bb') {
          source = `//@version=1
indicator("${p.name}", overlay = true, shorttitle = "${p.name.slice(0, 10)}")

len = input.int(${period}, "Window", min = 2, max = 100)
mult = input.float(2.0, "Multiplier", min = 0.5, max = 4.0)

[mid, up, dn] = ta.bb(close, len, mult)

plot(mid, "Midline", color = "${color}", linewidth = 1)
plot(up, "Upper Band", color = color.teal, linewidth = 1)
plot(dn, "Lower Band", color = color.red, linewidth = 1)
`;
        } else {
          source = `//@version=1
indicator("${p.name}", overlay = ${isOverlay}, shorttitle = "${p.name.slice(0, 10)}")

len = input.int(${period}, "Period", min = 1, max = 500)
val = ta.ema(close, len)
plot(val, "${p.name}", color = "${color}", linewidth = 2)
`;
        }

        const now = new Date().toISOString();
        const migratedRecord: SavedScriptRecord = {
          id: `migrated_preset_${i}_${Date.now().toString(36)}`,
          name: p.name.trim(),
          description: `Migrated from legacy custom script preset (${p.base?.toUpperCase() || 'EMA'} ${period})`,
          category: isOverlay ? 'Trend' : 'Momentum',
          folder: 'Migrated Presets',
          version: 1,
          langVersion: '1.0',
          overlay: isOverlay,
          isStarter: false,
          isFavorite: false,
          createdAt: now,
          updatedAt: now,
          inputs: { len: period },
          source,
        };

        out.push(migratedRecord);
        existingNames.add(nameKey);
      }

      return out;
    } catch {
      return existingScripts;
    }
  }

  private saveAll(scripts: SavedScriptRecord[]): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(SCRIPT_LIBRARY_STORAGE_KEY, JSON.stringify(scripts));
    } catch {
      // ignore quota errors
    }
  }
}

export const scriptLibrary = new ScriptLibraryRepository();
