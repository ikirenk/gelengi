import React, { useEffect, useState } from 'react';
import { Check, Shield, Trash2, UserPlus, X } from 'lucide-react';
import { apiFetch } from '../api';
import type { Proposal, Term, User } from '../types';

interface Props {
  user: User | null;
  activeTerm: Term | null;
}

interface TeamMember {
  id: number;
  user_id: number;
  term_id: number;
  role: 'moderator' | 'qa_checker';
  username: string;
}

interface AuditEntry {
  id: number;
  timestamp: string;
  action: string;
  actor_role: string;
  actor_username: string | null;
  target_type: string;
  target_id: number | null;
  status: string;
}

export const ModerationPage: React.FC<Props> = ({ user, activeTerm }) => {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [allUsers, setAllUsers] = useState<Array<{ id: number; username: string }>>([]);
  const [auditLogs, setAuditLogs] = useState<AuditEntry[]>([]);

  const [assignUsername, setAssignUsername] = useState('');
  const [assignRole, setAssignRole] = useState<'moderator' | 'qa_checker'>('qa_checker');
  const [msg, setMsg] = useState('');

  const loadProposals = async (termId: number) => {
    const res = await apiFetch<{ proposals: Proposal[] }>(`/api/proposals?term_id=${termId}`);
    setProposals(res.proposals);
  };

  const loadTeam = async (termId: number) => {
    const res = await apiFetch<{
      members: TeamMember[];
      users: Array<{ id: number; username: string }>;
    }>(`/api/moderation/terms/${termId}/team`);
    setTeam(res.members);
    setAllUsers(res.users);
  };

  const loadAudit = async () => {
    try {
      const res = await apiFetch<{ logs: AuditEntry[] }>('/api/audit?limit=40');
      setAuditLogs(res.logs);
    } catch {
      setAuditLogs([]);
    }
  };

  useEffect(() => {
    if (!activeTerm) return;
    loadProposals(activeTerm.id).catch(() => undefined);
    loadTeam(activeTerm.id).catch(() => undefined);
    loadAudit();
  }, [activeTerm?.id, user]);

  const reviewProposal = async (id: number, decision: 'approved' | 'rejected') => {
    setMsg('');
    try {
      await apiFetch(`/api/proposals/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setMsg(decision === 'approved' ? 'Talep onaylandı ve içerik güncellendi.' : 'Talep reddedildi.');
      if (activeTerm) loadProposals(activeTerm.id);
      loadAudit();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'İşlem başarısız.');
    }
  };

  const assignMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTerm) return;
    setMsg('');
    try {
      await apiFetch(`/api/moderation/terms/${activeTerm.id}/team`, {
        method: 'POST',
        body: JSON.stringify({ username: assignUsername, role: assignRole }),
      });
      setAssignUsername('');
      setMsg('Ekip ataması yapıldı.');
      loadTeam(activeTerm.id);
      loadAudit();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Atama yapılamadı.');
    }
  };

  const removeMember = async (userId: number) => {
    if (!activeTerm) return;
    setMsg('');
    try {
      await apiFetch(`/api/moderation/terms/${activeTerm.id}/team/${userId}`, {
        method: 'DELETE',
      });
      loadTeam(activeTerm.id);
      loadAudit();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Kaldırılamadı.');
    }
  };

  if (!user) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm dark:border-stone-800 dark:bg-clinic-darkSurface">
        Moderasyon paneli ve denetim kayıtları için moderatör, kontrol ekibi veya yönetici hesabıyla giriş yapın.
      </div>
    );
  }

  if (!activeTerm) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm dark:border-stone-800 dark:bg-clinic-darkSurface">
        Önce hesabınızdan veya üst menüden bir dönem/staj seçin.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <Shield className="h-5 w-5 text-clinic-teal" />
          Moderasyon, Ekip Yönetimi &amp; Denetim Kayıtları
        </h1>
        <p className="text-xs text-stone-600 dark:text-stone-400">
          Her dönem/stajda 1 moderatör ve moderatörden farklı en fazla 3 çıkmış kontrol ekibi üyesi bulunabilir.
        </p>
      </div>

      {msg && (
        <div className="rounded-xl bg-emerald-50 px-4 py-2 text-xs font-semibold text-clinic-teal dark:bg-emerald-950/50">
          {msg}
        </div>
      )}

      {/* Ekip Atama */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold">Dönem / Staj Ekibi</h2>
          <span className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-semibold text-stone-700 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300">
            {activeTerm.name}
          </span>
        </div>

        <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {team.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between rounded-xl border border-stone-200 px-3.5 py-2.5 text-xs dark:border-stone-700"
            >
              <div>
                <span className="font-bold">{m.username}</span>
                <span
                  className={`ml-2 rounded px-2 py-0.5 font-semibold ${
                    m.role === 'moderator'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  }`}
                >
                  {m.role === 'moderator' ? 'Moderatör (1/1)' : 'Çıkmış Kontrol Ekibi'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => removeMember(m.user_id)}
                className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={assignMember} className="flex flex-wrap items-center gap-2 text-xs">
          {user.isAdmin ? (
            <select
              required
              value={assignUsername}
              onChange={(e) => setAssignUsername(e.target.value)}
              className="rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
            >
              <option value="">Kullanıcı seç...</option>
              {allUsers.map((u) => (
                <option key={u.id} value={u.username}>
                  {u.username}
                </option>
              ))}
            </select>
          ) : (
            <input
              required
              minLength={3}
              value={assignUsername}
              onChange={(e) => setAssignUsername(e.target.value)}
              placeholder="Atanacak kullanıcı adı..."
              className="rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
            />
          )}
          <select
            value={assignRole}
            onChange={(e) => setAssignRole(e.target.value as 'moderator' | 'qa_checker')}
            className="rounded-xl border border-stone-300 bg-white px-3 py-2 dark:border-stone-700 dark:bg-stone-900"
          >
            <option value="qa_checker">Çıkmış Kontrol Ekibi (en fazla 3)</option>
            <option value="moderator">Moderatör (en fazla 1)</option>
          </select>
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-xl bg-clinic-teal px-4 py-2 font-semibold text-white"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Ata
          </button>
        </form>
      </section>

      {/* Bekleyen Değişiklik Talepleri */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
        <h2 className="mb-3 text-base font-bold">Not &amp; Sözlü Değişiklik Talepleri</h2>
        <div className="space-y-3">
          {proposals.length === 0 && (
            <p className="text-xs text-stone-500">Henüz değişiklik talebi yok.</p>
          )}
          {proposals.map((p) => (
            <div key={p.id} className="rounded-xl border border-stone-200 p-4 text-xs dark:border-stone-700">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-clinic-teal">{p.target_type}</span>
                  <span>{p.term_name}</span>
                  <span className="text-stone-500">Öneren: {p.proposer_label}</span>
                </div>
                <span
                  className={`rounded px-2 py-0.5 font-semibold ${
                    p.status === 'approved'
                      ? 'bg-emerald-100 text-emerald-800'
                      : p.status === 'rejected'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {p.status}
                </span>
              </div>
              {p.reason && <p className="mb-2 text-stone-600 dark:text-stone-400">Gerekçe: {p.reason}</p>}
              <pre className="max-h-40 overflow-auto rounded-lg bg-stone-50 p-2.5 font-sans text-xs dark:bg-stone-900">
                {p.payload_json}
              </pre>
              {p.status === 'pending' && (
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => reviewProposal(p.id, 'approved')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white"
                  >
                    <Check className="h-3.5 w-3.5" /> Onayla &amp; Uygula
                  </button>
                  <button
                    type="button"
                    onClick={() => reviewProposal(p.id, 'rejected')}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white"
                  >
                    <X className="h-3.5 w-3.5" /> Reddet
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Basit Denetim Kayıtları */}
      {auditLogs.length > 0 && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-clinic-darkSurface">
          <h2 className="mb-3 text-base font-bold">Basit Denetim Kayıtları (Kişisel Veri İçermez)</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-stone-200 text-stone-500 dark:border-stone-700">
                <tr>
                  <th className="py-2 pr-3">Zaman</th>
                  <th className="py-2 pr-3">İşlem</th>
                  <th className="py-2 pr-3">Kullanıcı / Rol</th>
                  <th className="py-2 pr-3">Hedef</th>
                  <th className="py-2">Sonuç</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-1.5 pr-3 font-mono text-[11px]">{l.timestamp}</td>
                    <td className="py-1.5 pr-3 font-semibold">{l.action}</td>
                    <td className="py-1.5 pr-3">
                      {l.actor_username || 'Anonim'} ({l.actor_role})
                    </td>
                    <td className="py-1.5 pr-3">
                      {l.target_type} {l.target_id ? `#${l.target_id}` : ''}
                    </td>
                    <td className="py-1.5">{l.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
