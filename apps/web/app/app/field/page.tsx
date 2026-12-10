'use client';

import { useState } from 'react';
import { FIELD_OUTCOMES, FIELD_PURPOSES } from '@ubos/shared';
import { useShell } from '@/components/AppShell';
import { PickWorkspace } from '@/components/PickWorkspace';
import { Beats } from '@/components/field/Beats';
import { MyDay } from '@/components/field/MyDay';
import { Report } from '@/components/field/Report';
import { Team } from '@/components/field/Team';

type Tab = 'day' | 'team' | 'beats' | 'report';

/** Field sales: my day (duty, check-ins, beat, nearby), the team's routes, beat plans and the field report. */
export default function FieldPage() {
  const { me, version, can } = useShell();
  const [tab, setTab] = useState<Tab>('day');
  if (!me.currentWorkspaceId) return <><div className="page-head"><h1>Field visits</h1></div><PickWorkspace text="Field visits belong to a business line." /></>;
  const wide = (me.permissions['field.work'] ?? 'OWN') !== 'OWN';
  const tabs: [Tab, string][] = [['day', 'My day'], ['team', wide ? 'Team & routes' : 'My routes'], ['beats', 'Beat plans'], ['report', 'Report']];
  return (
    <div className="fld">
      <div className="page-head">
        <div><h1>Field visits</h1><p className="muted small page-note">Start duty, check in and out at customers with your location, add a voice note, and follow your beat. Location is recorded only while you are on duty.</p></div>
      </div>
      <div className="dash-tabs" role="tablist">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`dash-tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'day' && <MyDay version={version} />}
      {tab === 'team' && <Team version={version} outcomes={FIELD_OUTCOMES} purposes={FIELD_PURPOSES} meId={me.user.id} />}
      {tab === 'beats' && <Beats version={version} canManage={can('field.manage')} />}
      {tab === 'report' && <Report version={version} outcomes={FIELD_OUTCOMES} />}
    </div>
  );
}
