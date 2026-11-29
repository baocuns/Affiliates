'use client';

import { useEffect, useRef, useState } from 'react';
import DataTable from '@/components/DataTable';
import { ZALO_GROUP_TEXT_LIMIT } from '@/lib/zalo-group';

const ENDPOINT = '/api/admin/zalo-groups';
const DATE_FORMAT = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
const DELIVERY_LABELS = {
  sending: ['Chờ xác nhận', 'status-pending'],
  sent: ['Đã gửi', 'status-paid'],
  failed: ['Gửi thất bại', 'status-cancelled'],
  unknown: ['Chưa xác nhận', 'status-pending'],
};

function groupLabel(chatId, displayName) {
  return displayName || `Nhóm ${chatId.slice(-8)}`;
}

async function readResponse(response) {
  if (response.redirected) throw new Error('Vui lòng đăng nhập lại bằng tài khoản admin.');
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || 'Không đọc được phản hồi từ máy chủ.');
  return data;
}

export default function ZaloGroupsPage() {
  const [dashboard, setDashboard] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [chatId, setChatId] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const pending = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(ENDPOINT, { signal: controller.signal })
      .then(readResponse)
      .then(data => {
        setDashboard(data);
        setLoadError('');
      })
      .catch(error => {
        if (!controller.signal.aborted) setLoadError(error.message);
      });
    return () => controller.abort();
  }, [refresh]);

  const groups = dashboard?.groups || [];
  const selectedGroup = groups.find(group => group.chat_id === chatId);
  const message = text.trim();
  const canSend = Boolean(selectedGroup && message && !sending);

  async function handleSend(event) {
    event.preventDefault();
    if (!canSend) return;

    if (pending.current?.chatId !== chatId || pending.current?.text !== message) {
      pending.current = { requestId: crypto.randomUUID(), chatId, text: message };
    }

    setSending(true);
    setFeedback(null);

    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pending.current),
      });
      const { status } = await readResponse(response);

      if (status === 'sent') {
        pending.current = null;
        setText('');
        setFeedback({ message: 'Đã gửi tin vào nhóm.', success: true });
      } else if (status === 'failed') {
        pending.current = null;
        setFeedback({ message: 'Gửi tin thất bại. Xem trạng thái trong lịch sử gửi.' });
      } else {
        setFeedback({ message: 'Chưa xác nhận được tin đã gửi. Bạn có thể kiểm tra lại trạng thái yêu cầu này.', check: true });
      }
    } catch (error) {
      setFeedback({ message: error.message, check: true });
    } finally {
      setSending(false);
      setRefresh(value => value + 1);
    }
  }

  const historyColumns = [
    { header: 'Thời gian', render: row => <time className="whitespace-nowrap" dateTime={row.created_at}>{DATE_FORMAT.format(new Date(row.created_at))}</time> },
    { header: 'Nhóm', render: row => groupLabel(row.chat_id, groups.find(group => group.chat_id === row.chat_id)?.display_name) },
    { header: 'Tin nhắn', render: row => <span className="block max-w-md whitespace-pre-wrap wrap-anywhere">{row.body}</span> },
    { header: 'Trạng thái', render: row => (
      <div className="space-y-1">
        <span className={`status-badge whitespace-nowrap ${DELIVERY_LABELS[row.status][1]}`}>{DELIVERY_LABELS[row.status][0]}</span>
        {row.zalo_error_code && <p className="text-xs text-muted">Mã lỗi Zalo {row.zalo_error_code}</p>}
      </div>
    ) },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title !mb-0">Gửi tin Zalo</h1>
        <button type="button" className="btn-secondary" onClick={() => setRefresh(value => value + 1)}>Tải lại</button>
      </div>

      {loadError && <p role="alert" className="text-sm text-red-700">{loadError}</p>}

      <form className="card" onSubmit={handleSend} aria-busy={sending}>
        <fieldset disabled={sending || !groups.length} className="space-y-4">
          <div className="form-field">
            <label htmlFor="zalo-group">Nhóm nhận tin</label>
            <select id="zalo-group" className="form-input" value={chatId} onChange={event => { setChatId(event.target.value); setFeedback(null); }} required>
              <option value="">Chọn nhóm Zalo</option>
              {groups.map(group => <option key={group.chat_id} value={group.chat_id}>{groupLabel(group.chat_id, group.display_name)}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="zalo-message">Nội dung</label>
            <textarea id="zalo-message" className="form-input min-h-28" value={text} onChange={event => { setText(event.target.value); setFeedback(null); }} maxLength={ZALO_GROUP_TEXT_LIMIT} rows={4} required aria-describedby="zalo-limit" />
            <p id="zalo-limit" className="text-right text-xs text-muted">{text.length} / {ZALO_GROUP_TEXT_LIMIT}</p>
          </div>
          {selectedGroup && message && (
            <div className="space-y-2 rounded-xl border border-border p-4">
              <h2 className="font-semibold">Xem trước · {groupLabel(selectedGroup.chat_id, selectedGroup.display_name)}</h2>
              <p className="whitespace-pre-wrap wrap-anywhere text-sm">{message}</p>
            </div>
          )}
          <button type="submit" className="btn-primary" disabled={!canSend}>
            {sending ? 'Đang gửi…' : feedback?.check ? 'Kiểm tra lại yêu cầu' : 'Gửi vào nhóm'}
          </button>
        </fieldset>
        {dashboard && groups.length === 0 && <p className="mt-4 text-sm text-muted">Trong nhóm Zalo, chọn tên bot sau dấu @ rồi gửi “kiểm tra nhóm”. Sau đó tải lại danh sách.</p>}
        {feedback && <p role={feedback.success ? 'status' : 'alert'} className={`mt-4 text-sm ${feedback.success ? 'text-green-700' : 'text-red-700'}`}>{feedback.message}</p>}
      </form>

      <section className="card" aria-labelledby="zalo-history-title">
        <h2 id="zalo-history-title" className="card-title">Lịch sử gửi</h2>
        <DataTable columns={historyColumns} data={dashboard?.messages} loading={!dashboard && !loadError} emptyMessage="Chưa có tin nhắn nào." />
      </section>
    </div>
  );
}
