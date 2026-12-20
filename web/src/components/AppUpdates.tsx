import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { Download, RotateCw } from "lucide-react";

type Status = {
  state: "checking" | "current" | "downloading" | "ready" | "unavailable" | "";
  version: string;
  progress: number | null;
};
export function AppUpdates({ compact = false }: { compact?: boolean }) {
  const status = useQuery({
    queryKey: ["appUpdate"],
    queryFn: () => invoke<Status>("update_status"),
    refetchInterval: (query) => (query.state.data?.state === "downloading" ? 1500 : 10000),
  });
  const version = useQuery({ queryKey: ["appVersion"], queryFn: getVersion, staleTime: Infinity });
  const update = status.data;
  if (compact && update?.state !== "ready") return null;
  if (update?.state === "ready")
    return (
      <button
        className="text-link"
        title={`Version ${update.version} will install on quit`}
        onClick={() => void invoke("restart_to_update")}
      >
        <RotateCw size={14} />
        Restart to update
      </button>
    );
  const busy = update?.state === "checking" || update?.state === "downloading";
  const message =
    update?.state === "downloading"
      ? `Downloading ${update.version} ${update.progress == null ? "" : update.progress + "%"}`
      : update?.state === "unavailable"
        ? "Update check unavailable. Will retry automatically."
        : update?.state === "current"
          ? "You have the latest version."
          : "Checking for updates…";
  return (
    <div className="app-updates">
      <b>Pit Wall {version.data}</b>
      <p aria-live="polite">{message}</p>
      <button
        className="text-link"
        disabled={busy}
        onClick={async () => {
          const check = invoke("check_for_updates");
          await status.refetch();
          await check;
          await status.refetch();
        }}
      >
        <Download size={14} />
        Check for updates
      </button>
    </div>
  );
}
