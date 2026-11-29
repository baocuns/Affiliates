import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { createSupabaseAdmin } from '@/lib/supabase-admin';
import { sendMessage } from '@/lib/zalo';
import { isZaloGroupId, ZALO_GROUP_TEXT_LIMIT } from '@/lib/zalo-group';

const MESSAGE_COLUMNS = 'id, chat_id, body, status, zalo_message_id, zalo_error_code, created_at';
const REQUEST_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

async function requireAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { failure: NextResponse.json({ error: 'Phiên đăng nhập đã hết hạn.' }, { status: 401 }) };

  const { data: isAdmin, error } = await supabase.rpc('is_admin');
  if (error) throw error;
  if (!isAdmin) return { failure: NextResponse.json({ error: 'Bạn cần quyền quản trị để gửi tin.' }, { status: 403 }) };

  return { supabase, user };
}

export async function GET() {
  try {
    const { supabase, failure } = await requireAdmin();
    if (failure) return failure;

    const [groups, messages] = await Promise.all([
      supabase.from('zalo_groups').select('chat_id, display_name').order('created_at', { ascending: false }),
      supabase.from('zalo_group_messages').select(MESSAGE_COLUMNS).order('created_at', { ascending: false }).limit(30),
    ]);
    if (groups.error) throw groups.error;
    if (messages.error) throw messages.error;

    return NextResponse.json({ groups: groups.data, messages: messages.data });
  } catch (error) {
    console.error('[Zalo groups] Load error:', error.code || error.name);
    return NextResponse.json({ error: 'Không tải được danh sách nhóm và lịch sử gửi.' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const { supabase, user, failure } = await requireAdmin();
    if (failure) return failure;

    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
      return NextResponse.json({ error: 'Yêu cầu gửi tin phải ở dạng JSON.' }, { status: 415 });
    }

    const payload = await request.json().catch(() => null);
    const { requestId, chatId, text } = payload || {};
    const body = typeof text === 'string' ? text.trim() : '';
    if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId) || !isZaloGroupId(chatId) || !body || body.length > ZALO_GROUP_TEXT_LIMIT) {
      return NextResponse.json({ error: `Chọn nhóm và nhập tin nhắn từ 1 đến ${ZALO_GROUP_TEXT_LIMIT} ký tự.` }, { status: 400 });
    }

    const { data: group, error: groupError } = await supabase.from('zalo_groups').select('chat_id').eq('chat_id', chatId).maybeSingle();
    if (groupError) throw groupError;
    if (!group) return NextResponse.json({ error: 'Bot chưa ghi nhận nhóm này.' }, { status: 404 });

    const admin = createSupabaseAdmin();
    const { error: insertError } = await admin.from('zalo_group_messages').insert({ id: requestId, chat_id: chatId, admin_id: user.id, body });
    if (insertError?.code === '23505') {
      const { data: previous, error } = await admin.from('zalo_group_messages').select('chat_id, admin_id, body, status').eq('id', requestId).single();
      if (error) throw error;
      if (previous.chat_id !== chatId || previous.admin_id !== user.id || previous.body !== body) {
        return NextResponse.json({ error: 'Yêu cầu gửi tin bị trùng mã.' }, { status: 409 });
      }
      return NextResponse.json({ status: previous.status });
    }
    if (insertError) throw insertError;

    let delivery;
    try {
      delivery = await sendMessage(group.chat_id, body);
    } catch (error) {
      console.error('[Zalo groups] Send setup error:', error.name);
      delivery = { ok: false, rejected: true };
    }

    let status = 'unknown';
    if (delivery.ok) status = 'sent';
    else if (delivery.rejected) status = 'failed';

    const { error: updateError } = await admin.from('zalo_group_messages').update({
      status,
      zalo_message_id: delivery.result?.message_id || null,
      zalo_error_code: delivery.errorCode == null ? null : String(delivery.errorCode),
    }).eq('id', requestId);

    if (updateError) {
      console.error('[Zalo groups] Save delivery status error:', updateError.code);
      return NextResponse.json({ status: 'unknown' }, { status: 202 });
    }

    return NextResponse.json({ status });
  } catch (error) {
    console.error('[Zalo groups] Send error:', error.code || error.name);
    return NextResponse.json({ error: 'Không xác nhận được yêu cầu gửi. Bạn có thể kiểm tra lại từ biểu mẫu.' }, { status: 500 });
  }
}
