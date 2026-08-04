/**
 * Phase 2, Ingest.
 *
 * Two surfaces sharing a screen because they share a job: getting data into the workspace
 * without anything unsafe or unlabelled getting through.
 *
 * the privacy gate, blocking, not advisory
 * CSV upload, mapping and joining
 *
 * The design note is worth keeping in view: the gate is also a teaching surface.
 * A geneticist who has never handled a DICOM learns from it that headers carry PHI, which
 * is why every check renders its description even when it passes.
 */
import { useState } from 'react';
import { Tabs } from '@/components/primitives';
import { PrivacyGate } from '@/components/ingest/PrivacyGate';
import { ExpressionUpload } from '@/components/ingest/ExpressionUpload';
import { ClinicalUpload } from '@/components/ingest/ClinicalUpload';
import { JoinReview } from '@/components/ingest/JoinReview';
import { useWorkspace } from '@/store/workspace';
import type { ClinicalTableDraft, ExpressionMatrixDraft } from '@/types/domain';

type Tab = 'images' | 'expression' | 'clinical' | 'join';

export function Ingest() {
  const [tab, setTab] = useState<Tab>('images');
  const [expressionDraft, setExpressionDraft] = useState<ExpressionMatrixDraft | null>(null);
  const [expressionMatrixId, setExpressionMatrixId] = useState<string | null>(null);
  const [clinicalDraft, setClinicalDraft] = useState<ClinicalTableDraft | null>(null);
  const staged = useWorkspace((s) => s.stagedReports);

  const blocked = staged.filter((r) => r.status === 'failed').length;
  const review = staged.filter((r) => r.status === 'quarantined').length;

  return (
    <div className="p-4 flex flex-col gap-3 max-w-[1180px]">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl text-primary">Ingest</h1>
        <p className="text-sec text-secondary max-w-[780px] leading-relaxed">
          Nothing enters the workspace until it clears de-identification. Expression and clinical
          tables are parsed here too, and every inference the parser makes is put to you as a question
          rather than applied silently, getting the units wrong invalidates everything downstream.
        </p>
      </header>

      <Tabs<Tab>
        active={tab}
        onChange={setTab}
        tabs={[
          {
            id: 'images',
            label: 'Imaging & privacy',
            badge:
              blocked > 0 ? (
                <span
                  className="num text-micro px-1 rounded-sm"
                  style={{ background: 'var(--negative)', color: 'var(--bg-base)' }}
                >
                  {blocked}
                </span>
              ) : review > 0 ? (
                <span
                  className="num text-micro px-1 rounded-sm"
                  style={{ background: 'var(--caution)', color: 'var(--bg-base)' }}
                >
                  {review}
                </span>
              ) : undefined,
          },
          {
            id: 'expression',
            label: 'Expression matrix',
            badge: expressionMatrixId ? <span className="text-micro text-positive">✓</span> : undefined,
          },
          {
            id: 'clinical',
            label: 'Clinical table',
            badge: clinicalDraft ? <span className="text-micro text-positive">✓</span> : undefined,
          },
          { id: 'join', label: 'Join & build dataset' },
        ]}
      />

      {tab === 'images' && <PrivacyGate />}
      {tab === 'expression' && (
        <ExpressionUpload
          draft={expressionDraft}
          onDraft={setExpressionDraft}
          onCommitted={(m) => {
            setExpressionMatrixId(m.id);
            setTab('clinical');
          }}
          committedId={expressionMatrixId}
        />
      )}
      {tab === 'clinical' && (
        <ClinicalUpload draft={clinicalDraft} onDraft={setClinicalDraft} onDone={ () => setTab('join')} />
      )}
      {tab === 'join' && (
        <JoinReview
          expressionDraft={expressionDraft}
          expressionMatrixId={expressionMatrixId}
          clinicalDraft={clinicalDraft}
        />
      )}
    </div>
  );
}
