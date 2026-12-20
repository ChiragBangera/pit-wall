import { desktop } from "@/lib/desktop";
import { AppUpdates } from "@/components/AppUpdates";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { lazy, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router";
import { Loading, Problem } from "@/components/Status";
import { archiveQuery } from "@/lib/api";
import { applyTheme } from "@/lib/theme";

import { Shell } from "@/routes/Shell";

// Each view loads on demand, so the charting library is only fetched by pages that draw charts.
const lazyRoute = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
const ProgressPage = lazyRoute(() => import("@/routes/Progress"), "ProgressPage");
const CarsPage = lazyRoute(() => import("@/routes/Cars"), "CarsPage");
const DebriefPage = lazyRoute(() => import("@/routes/Debrief"), "DebriefPage");
const DuelPage = lazyRoute(() => import("@/routes/Duel"), "DuelPage");
const RacePage = lazyRoute(() => import("@/routes/Race"), "RacePage");
const SeasonPage = lazyRoute(() => import("@/routes/Season"), "SeasonPage");
const TrackPage = lazyRoute(() => import("@/routes/Track"), "TrackPage");
import "@/styles/app.css";

applyTheme();
const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

function Landing() {
  const { data, error } = useQuery(archiveQuery);
  if (data?.latest) return <Navigate replace to={`/${data.latest.join("/")}/duel`} />;
  return (
    <main className="mx-auto max-w-xl p-10">
      <h1 className="text-3xl">Pit Wall</h1>
      {error ? (
        <Problem title="Connection interrupted">
          {desktop ? error.message : "Reconnecting to the local engine…"}
        </Problem>
      ) : !data || data.enabled ? (
        <>
          <Loading
            what={
              data?.active?.[1]
                ? `${data.active[0]} · Round ${data.active[1]} · ${data.active[2]}`
                : "the race calendar"
            }
          />
          <p className="text-ink-2">
            The first session opens automatically once timing and telemetry have been verified. Leave the app
            running while it downloads.
          </p>
          {data?.failed.length ? (
            <p className="mt-3 text-warn">Some feeds are unavailable. The engine will retry automatically.</p>
          ) : null}
        </>
      ) : (
        <Problem title="Automatic downloads are disabled">There are no sessions in the local archive.</Problem>
      )}
      {desktop && <AppUpdates />}
    </main>
  );
}

function NotFound() {
  return (
    <Problem title="There is nothing at this address">
      <Link className="underline underline-offset-2" to="/">
        Go to the latest race weekend
      </Link>
    </Problem>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/:year/:round/:session" element={<Shell />}>
            <Route path="debrief" element={<DebriefPage />} />
            <Route path="duel" element={<DuelPage />} />
            <Route path="progress" element={<ProgressPage />} />
            <Route path="cars" element={<CarsPage />} />
            <Route path="race" element={<RacePage />} />
            <Route path="track" element={<TrackPage />} />
            <Route path="season" element={<SeasonPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route
            path="*"
            element={
              <main className="p-8">
                <NotFound />
              </main>
            }
          />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
