import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { KitchenSink } from '@/routes/KitchenSink';
import { Workspace } from '@/routes/Workspace';
import { Ingest } from '@/routes/Ingest';
import { Feasibility } from '@/routes/Feasibility';
import { Composer } from '@/routes/Composer';
import { RunView } from '@/routes/RunView';
import { Results } from '@/routes/Results';
import { Compare } from '@/routes/Compare';
import { useWorkspace } from '@/store/workspace';

export function App() {
  const init = useWorkspace((s) => s.init);

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<Workspace />} />
          <Route path="/ingest" element={<Ingest />} />
          <Route path="/feasibility" element={<Feasibility />} />
          <Route path="/compose" element={<Composer />} />
          <Route path="/compose/:experimentId" element={<Composer />} />
          <Route path="/experiments/:id" element={<Results />} />
          <Route path="/experiments/:id/run" element={<RunView />} />
          <Route path="/compare" element={<Compare />} />
          <Route path="/kitchen-sink" element={<KitchenSink />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
