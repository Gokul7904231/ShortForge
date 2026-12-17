/**
 * FactoryOS V3 Local Render Adapter (Node/TypeScript)
 * Dispatches RenderIntent payloads to the standalone factoryos-render Python engine
 * via direct JSON stdin/stdout protocol with zero shell interpolation.
 */

import { spawn, ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs';

export interface LocalRenderOutputSettings {
  width?: number;
  height?: number;
  fps?: number;
  video_codec?: string;
  audio_codec?: string;
}

export interface LocalRenderShotIntent {
  id: string;
  recipe_id: string;
  start_seconds: float;
  duration_seconds: float;
  props?: Record<string, any>;
  motion?: Record<string, any>;
  assets?: any[];
}

export interface LocalRenderScope {
  mode: "SURGICAL_SCENE";
  repair_id: string;
  force_scene_ids: string[];
  affected_frame_range?: { start_frame: number; end_frame: number };
}

export interface LocalRenderSceneIntent {
  scene_id: string;
  template_id: string;
  narration_text: string;
  duration_seconds: number;
  shots?: LocalRenderShotIntent[];
  audio_track?: {
    track_id: string;
    audio_path: string;
    start_seconds?: number;
    duration_seconds?: number;
    volume?: number;
    source_in_seconds?: number;
  };
  audio_tracks?: readonly {
    track_id: string;
    audio_path: string;
    start_seconds?: number;
    duration_seconds?: number;
    volume?: number;
    is_narration?: boolean;
    source_in_seconds?: number;
    source_duration_seconds?: number;
    playback_rate?: number;
    fade_in_seconds?: number;
    fade_out_seconds?: number;
  }[];
  captions?: readonly {
    text: string;
    start_seconds: number;
    duration_seconds: number;
    words?: readonly {
      word: string;
      start: number;
      end: number;
    }[];
    style?: string;
  }[];
  background?: Record<string, unknown>;
}

export interface LocalRenderIntent {
  project_id: string;
  title: string;
  output_path: string;
  scenes: LocalRenderSceneIntent[];
  output?: LocalRenderOutputSettings;
  safe_area?: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  metadata?: Record<string, any>;
  repair_scope?: LocalRenderScope;
}

export interface PreviewReceipt {
  output_path: string;
  output_sha256: string;
  width: number;
  height: number;
  fps: number;
  timestamp_seconds: number;
}

export interface RenderReceipt {
  run_id: string;
  renderer_version: string;
  intent_hash: string;
  composition_hash: string;
  output_path: string;
  output_sha256: string;
  width: number;
  height: number;
  fps: number;
  duration_seconds: number;
  total_frames: number;
  render_time_ms: number;
  render_mode: string;
  ffmpeg_version: string;
  cache_hits: number;
  cache_misses: number;
  scenes_rendered: string[];
  scenes_rebuilt?: string[];
  repair_mode?: string | null;
  forced_scene_ids?: string[];
  validation: {
    is_valid: boolean;
    file_exists: boolean;
    file_size_bytes: number;
    duration_seconds: number;
    width: number;
    height: number;
    has_video_stream: boolean;
    has_audio_stream: boolean;
    codec: string;
    errors: string[];
  };
}

export interface RendererHealth {
  installed: boolean;
  version?: string;
  pythonVersion?: string;
  ffmpegVersion?: string;
  pillowVersion?: string;
  allHealthy: boolean;
  details?: Record<string, any>;
}

type float = number;

export class LocalRenderAdapter {
  private static instance: LocalRenderAdapter | null = null;
  private pythonBin: string;
  private renderBin: string | null = null;

  private constructor() {
    this.pythonBin = process.env.FACTORYOS_RENDER_PYTHON || (os.platform() === 'win32' ? 'python' : 'python3');
    if (process.env.FACTORYOS_RENDER_BIN) {
      this.renderBin = process.env.FACTORYOS_RENDER_BIN;
    }
  }

  public static getInstance(): LocalRenderAdapter {
    if (!LocalRenderAdapter.instance) {
      LocalRenderAdapter.instance = new LocalRenderAdapter();
    }
    return LocalRenderAdapter.instance;
  }

  /**
   * Healthcheck using doctor command
   */
  public async healthCheck(): Promise<RendererHealth> {
    try {
      const response = await this.executeCommand<{ diagnostics: any }>('doctor', {}, undefined, 15_000);
      if (response && response.diagnostics) {
        const d = response.diagnostics;
        return {
          installed: true,
          version: d.rendererVersion,
          pythonVersion: d.pythonVersion,
          ffmpegVersion: d.checks?.ffmpeg?.version,
          pillowVersion: d.checks?.pillow?.version,
          allHealthy: d.allHealthy,
          details: d
        };
      }
      return { installed: false, allHealthy: false };
    } catch (err) {
      return { installed: false, allHealthy: false };
    }
  }

  /**
   * Render video from RenderIntent
   */
  public async preview(
    intent: LocalRenderIntent,
    outputPath: string,
    timestampSeconds = 0,
  ): Promise<PreviewReceipt> {
    const response = await this.executeCommand<{ preview: PreviewReceipt }>("preview", {
      renderIntent: intent,
      outputPath,
      timestampSeconds,
    });
    if (!response || !response.preview) {
      throw new Error("Local renderer failed to produce a deterministic preview.");
    }
    return response.preview;
  }

  public async render(
    intent: LocalRenderIntent,
    runId?: string,
    onProgress?: (progressMessage: string) => void,
    timeoutMs = 300_000,
  ): Promise<RenderReceipt> {
    const response = await this.executeCommand<{ receipt: RenderReceipt }>('render', {
      renderIntent: intent,
      runId: runId || `node_${Date.now()}`
    }, onProgress, timeoutMs);

    if (!response || !response.receipt) {
      throw new Error('Local renderer failed to produce a valid RenderReceipt');
    }

    return response.receipt;
  }

  /**
   * Core JSON protocol communication over stdin/stdout
   */
  private executeCommand<T = any>(
    command: string,
    payload: Record<string, any>,
    onProgress?: (msg: string) => void,
    timeoutMs = 300_000,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const requestPayload = {
        protocolVersion: '1.0',
        requestId,
        command,
        ...payload
      };

      const cmdArgs = this.renderBin 
        ? [this.renderBin, '--adapter']
        : [this.pythonBin, '-m', 'factoryos_render.cli', '--adapter'];

      const executable = cmdArgs[0];
      const args = cmdArgs.slice(1);

      // Dynamically locate packages/factoryos-render/src
      let searchDir = process.cwd();
      let renderSrcPath = "";
      for (let i = 0; i < 5; i++) {
        const candidate = path.join(searchDir, "packages", "factoryos-render", "src");
        if (fs.existsSync(candidate)) {
          renderSrcPath = candidate;
          break;
        }
        searchDir = path.dirname(searchDir);
      }

      const currentPythonPath = process.env.PYTHONPATH || "";
      const pythonPath = renderSrcPath
        ? currentPythonPath ? `${renderSrcPath}${path.delimiter}${currentPythonPath}` : renderSrcPath
        : currentPythonPath;

      const child: ChildProcess = spawn(executable, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONPATH: pythonPath,
        },
      });

      let stdoutData = '';
      let stderrData = '';

      child.stdout?.on('data', (chunk) => {
        stdoutData += chunk.toString();
      });

      child.stderr?.on('data', (chunk) => {
        const text = chunk.toString();
        stderrData += text;
        if (onProgress && text.includes('[RENDER_PROGRESS]')) {
          onProgress(text.trim());
        }
      });

      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {}
        finish(() => reject(new Error(`factoryos-render timed out after ${timeoutMs}ms (${command})`)));
      }, timeoutMs);

      child.on('error', (err) => {
        finish(() => reject(new Error(`Failed to spawn factoryos-render: ${err.message}`)));
      });

      child.on('close', (code) => {
        if (!stdoutData.trim()) {
          return finish(() => reject(new Error(`factoryos-render exited with code ${code}. Stderr: ${stderrData}`)));
        }

        try {
          const parsed = JSON.parse(stdoutData.trim());
          if (parsed.status === 'FAILED') {
            return finish(() => reject(new Error(`Render failed [${parsed.error?.code}]: ${parsed.error?.message}`)));
          }
          finish(() => resolve(parsed as T));
        } catch (parseErr: any) {
          finish(() => reject(new Error(`Failed to parse renderer output: ${stdoutData}. Stderr: ${stderrData}`)));
        }
      });

      // Send payload over stdin and close
      child.stdin?.write(JSON.stringify(requestPayload));
      child.stdin?.end();
    });
  }
}