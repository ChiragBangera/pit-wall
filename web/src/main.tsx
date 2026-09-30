import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { lazy, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router";
import { Loading, Problem } from "@/components/Status";
import { scheduleQuery } from "@/lib/api";
import { applyTheme } from "@/lib/theme";
import { YEAR } from "@/lib/year";
import { Shell } from "@/routes/Shell";

// Each view loads on demand, so the charting library is only fetched by pages that draw charts.
const lazyRoute = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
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
  const schedule = useQuery(scheduleQuery(YEAR));
  if (schedule.isPending) return <Loading what="calendar" />;
  const latest = [...(schedule.data?.events ?? [])].reverse().find((e) => e.available.length > 0);
  if (!latest) {
    return (
      <main className="p-8">
        <Problem title="No sessions have been prepared yet">Run "npm run sync -- 15" in the project folder, then reload this page.</Problem>
      </main>
    );
  }
  const code = latest.available.includes("R") ? "R" : latest.available.includes("Q") ? "Q" : latest.available[0];
  return <Navigate replace to={`/${YEAR}/${latest.round}/${code}/debrief`} />;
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
