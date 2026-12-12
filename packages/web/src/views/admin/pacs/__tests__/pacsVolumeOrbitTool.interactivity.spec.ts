import { beforeEach, describe, expect, it, vi } from "vitest";

// 交互期排帧与升清属于纯逻辑，用假视口 + 手动 rAF 队列即可覆盖，不需要真 WebGL
const host = vi.hoisted(() => {
  const state: Record<string, unknown> = {};
  const viewport = {
    getCamera: vi.fn(),
    setCamera: vi.fn(),
    setProperties: vi.fn(),
    render: vi.fn(),
    getImageData: vi.fn(() => ({ dimensions: [512, 512, 198], spacing: [0.7, 0.7, 1.5] }))
  };
  return { state, viewport, enabled: { viewport } };
});

vi.mock("@cornerstonejs/core", () => ({ getEnabledElement: () => host.enabled }));
vi.mock("@cornerstonejs/tools", () => ({
  BaseTool: class {
    configuration: Record<string, unknown>;
    constructor(_toolProps: unknown, defaultToolProps?: { configuration?: Record<string, unknown> }) {
      this.configuration = defaultToolProps?.configuration ?? {};
    }
  }
}));

const { default: VolumeOrbitTool } = await import("../pacsVolumeOrbitTool");

let frames: FrameRequestCallback[] = [];
let frameId = 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  frames = [];
  frameId = 0;
  globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => {
    frames.push(callback);
    return ++frameId;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;
  Object.assign(host.state, {
    position: [0, 0, 300],
    focalPoint: [0, 0, 0],
    viewUp: [0, 1, 0],
    parallelProjection: true,
    parallelScale: 120
  });
  host.viewport.getCamera.mockImplementation(() => ({ ...host.state }));
  host.viewport.setCamera.mockImplementation((camera: Record<string, unknown>) => {
    Object.assign(host.state, camera);
  });
});

function runFrame(): void {
  const pending = frames;
  frames = [];
  pending.forEach((callback) => callback(16));
}

function drag(tool: InstanceType<typeof VolumeOrbitTool>, element: HTMLElement): void {
  tool.mouseDragCallback({ detail: { element, deltaPoints: { canvas: [4, 2] } } });
}

describe("VolumeOrbitTool 交互期排帧", () => {
  it("同一帧内的多次拖拽与滚轮只排一帧、只出一张图", () => {
    const tool = new VolumeOrbitTool();
    const element = document.createElement("div");
    drag(tool, element);
    drag(tool, element);
    tool.mouseWheelCallback({ detail: { element, wheel: { direction: -1 } } });
    tool.mouseWheelCallback({ detail: { element, wheel: { direction: -1 } } });

    expect(frames.length).toBe(1);
    runFrame();
    // 一次轨道旋转 + 一次合并后的缩放
    expect(host.viewport.setCamera).toHaveBeenCalledTimes(2);
    expect(host.viewport.render).toHaveBeenCalledTimes(1);
    expect(host.viewport.setProperties).toHaveBeenCalledWith({ sampleDistanceMultiplier: 8 });
  });

  it("滚轮缩放同样走交互期降采样", () => {
    const tool = new VolumeOrbitTool();
    tool.mouseWheelCallback({ detail: { element: document.createElement("div"), wheel: { direction: 1 } } });
    runFrame();
    expect(host.viewport.setProperties).toHaveBeenCalledWith({ sampleDistanceMultiplier: 8 });
    expect(host.viewport.render).toHaveBeenCalledTimes(1);
  });

  it("pointerup 后先回一半倍率，下一帧再回全质量", () => {
    const tool = new VolumeOrbitTool();
    drag(tool, document.createElement("div"));
    runFrame();
    expect(host.viewport.setProperties).toHaveBeenLastCalledWith({ sampleDistanceMultiplier: 8 });

    window.dispatchEvent(new Event("pointerup"));
    expect(host.viewport.setProperties).toHaveBeenLastCalledWith({ sampleDistanceMultiplier: 4 });
    runFrame();
    expect(host.viewport.setProperties).toHaveBeenLastCalledWith({ sampleDistanceMultiplier: 1 });
  });

  it("滚轮手势空闲 140ms 后才升清", () => {
    const tool = new VolumeOrbitTool();
    tool.mouseWheelCallback({ detail: { element: document.createElement("div"), wheel: { direction: -1 } } });
    runFrame();

    vi.advanceTimersByTime(139);
    expect(host.viewport.setProperties).toHaveBeenLastCalledWith({ sampleDistanceMultiplier: 8 });
    vi.advanceTimersByTime(1);
    expect(host.viewport.setProperties).toHaveBeenLastCalledWith({ sampleDistanceMultiplier: 4 });
  });

  it("拖拽中的 pointermove 不影响降采样，松手后的移动才升清", () => {
    const tool = new VolumeOrbitTool();
    drag(tool, document.createElement("div"));
    runFrame();

    window.dispatchEvent(new MouseEvent("pointermove", { buttons: 1 }));
    expect(host.viewport.setProperties).toHaveBeenLastCalledWith({ sampleDistanceMultiplier: 8 });
    // 指针在窗口外松开时收不到 pointerup，靠「无按键的第一次移动」收尾
    window.dispatchEvent(new MouseEvent("pointermove", { buttons: 0 }));
    expect(host.viewport.setProperties).toHaveBeenLastCalledWith({ sampleDistanceMultiplier: 4 });
  });

  it("切换工具时立即恢复到全质量，不留粗采样", () => {
    const tool = new VolumeOrbitTool();
    drag(tool, document.createElement("div"));
    runFrame();

    tool.onSetToolDisabled();
    expect(host.viewport.setProperties).toHaveBeenLastCalledWith({ sampleDistanceMultiplier: 1 });
  });
});
