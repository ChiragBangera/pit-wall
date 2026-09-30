import { useEffect, useRef } from "react";
import { echarts, type EChartsOption } from "./echarts";

interface ChartProps {
  option: EChartsOption;
  height: number;
  label: string;
  /** Called with the axis value (for line charts) under the cursor, or null when it leaves. */
  onCursor?: (value: number | null) => void;
}

type Instance = ReturnType<typeof echarts.init>;

/** One ECharts instance that resizes with its container and is disposed on unmount. */
export function Chart({ option, height, label, onCursor }: ChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<Instance | null>(null);
  const cursor = useRef(onCursor);
  useEffect(() => {
    cursor.current = onCursor;
  }, [onCursor]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const chart = echarts.init(element, undefined, { renderer: "canvas" });
    instance.current = chart;
    chart.on("updateAxisPointer", (event: unknown) => {
      const info = (event as { axesInfo?: { value: number }[] }).axesInfo?.[0];
      cursor.current?.(info ? info.value : null);
    });
    chart.getZr().on("globalout", () => cursor.current?.(null));
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.dispose();
      instance.current = null;
    };
  }, []);

  useEffect(() => {
    instance.current?.setOption(option, { notMerge: true });
  }, [option]);

  return <div ref={host} role="img" aria-label={label} style={{ width: "100%", height }} />;
}
