import { after, NextResponse } from 'next/server';
import { buildAffiliateLink, processShopeeUrl, isValidShopeeUrl, isShortLink, generateShortId } from '@/lib/shopee';
import { getProductInfo } from '@/lib/scraper';
import { sendMessage, sendChatAction } from '@/lib/zalo';
import { createSupabaseAdmin, supabaseAdmin } from '@/lib/supabase-admin';
import { getGeminiReply } from '@/lib/gemini';
import { isZaloGroupId } from '@/lib/zalo-group';

export const maxDuration = 45;

/**
 * Extract URLs from a text message
 */
function extractUrls(text) {
  const urlRegex = /https?:\/\/[^\s]+/gi;
  return text.replace(/(https?)\\:(?=\/\/)/gi, '$1:').match(urlRegex) || [];
}

/**
 * Find the first Shopee URL in a list of URLs
 */
function findShopeeUrl(urls) {
  return urls.find(url => {
    try {
      return isValidShopeeUrl(url) || isShortLink(url);
    } catch {
      return false;
    }
  });
}

/**
 * Check if the text is a valid email
 */
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Format product info into a nice chat message
 */
function formatReply(product, affiliateLink, isTracked) {
  const lines = ['🛒 Sản phẩm Shopee\n'];

  if (product?.name) {
    lines.push(`📦 ${product.name}`);
  }

  if (product?.description) {
    // Truncate long descriptions for chat readability
    const desc = product.description.length > 200
      ? product.description.substring(0, 200) + '...'
      : product.description;
    lines.push(`📝 ${desc}`);
  }

  lines.push('');
  lines.push(`🔗 Link Affiliate:`);
  lines.push(affiliateLink);
  lines.push('');
  lines.push(isTracked ? '👆 Link này đã được gắn theo dõi hoa hồng cho tài khoản của bạn.' : '👆 Bấm link trên để xem sản phẩm trên Shopee.');

  return lines.join('\n');
}

const HELP_MESSAGE = `👋 Xin chào! Tôi là bot chuyển đổi link Shopee.

📎 Hãy gửi link sản phẩm Shopee, tôi sẽ tạo link affiliate giúp bạn!

📌 Cách gửi link:
1. Paste link vào ô tin nhắn
2. Bấm ✕ để tắt thẻ xem trước liên kết
3. Bấm Gửi

Hỗ trợ link từ app (s.shopee.vn) và link web (shopee.vn).`;

const NOT_SHOPEE_MESSAGE = `⚠️ Link bạn gửi không phải link Shopee.

📎 Tôi chỉ hỗ trợ chuyển đổi link từ shopee.vn hoặc s.shopee.vn. Hãy thử lại nhé!`;

const UNSUPPORTED_MESSAGE_AUTHED = `⚠️ Tôi không đọc được tin nhắn dạng thẻ liên kết.

📌 Hãy gửi lại link theo cách sau:
1. Paste link vào ô tin nhắn
2. Bấm ✕ để tắt thẻ xem trước liên kết
3. Bấm Gửi`;

const NEED_AUTH_MESSAGE = `👋 Chào bạn! Bạn chưa liên kết tài khoản để sử dụng tính năng tạo link affiliate.

📱 Vui lòng cung cấp **địa chỉ Email** của bạn tại đây:
- Nếu bạn ĐÃ CÓ tài khoản trên web, hãy nhập chính xác email đó (bot sẽ gửi OTP).
- Nếu bạn CHƯA CÓ tài khoản, bot sẽ tự động tạo cho bạn một tài khoản mới.`;

const GROUP_HELP_MESSAGE = 'Bạn có thể @bot kèm link sản phẩm để tạo link affiliate trong nhóm. Bạn xem hoa hồng trong mục Hoa hồng trên dashboard. Để liên kết tài khoản, hãy nhắn riêng cho bot nhé.';

async function convertAndReply({ shopeeUrl, db, userId, sendReply, suggestLinking = false }) {
  const affiliateId = process.env.SHOPEE_AFFILIATE_ID;
  if (!affiliateId) {
    await sendReply('❌ Bot chưa được cấu hình Affiliate ID. Vui lòng liên hệ admin.', 'shopee_unconfigured');
    return;
  }

  let result;
  const subId1 = process.env.SHOPEE_SUB_ID || '';
  try {
    result = await processShopeeUrl(shopeeUrl, affiliateId, subId1);
  } catch (error) {
    console.warn('[Zalo webhook] Shopee URL processing failed', { errorName: error?.name });
    await sendReply('Mình chưa tạo được link affiliate. Bạn kiểm tra lại link sản phẩm Shopee rồi thử lại nhé.', 'shopee_conversion_error');
    return;
  }

  const product = await getProductInfo(result.productUrl);
  let affiliateLink = result.affiliateLink;
  let trackingSaved = false;

  if (userId) {
    const conversion = {
      user_id: userId,
      original_url: result.originalUrl,
      product_name: product?.name || 'Sản phẩm Shopee',
      product_image: product?.image || null,
      product_description: product?.description || null,
      shop_id: parseInt(result.shopId) || null,
      item_id: parseInt(result.itemId) || null,
      source: 'zalo',
    };

    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        const shortId = generateShortId();
        const trackedLink = buildAffiliateLink(result.productUrl, affiliateId, subId1, shortId);
        const { error } = await db.from('conversions').insert({
          ...conversion, short_id: shortId, affiliate_url: trackedLink,
        });

        if (!error) {
          affiliateLink = trackedLink;
          trackingSaved = Boolean(subId1);
          break;
        }
        if (error.code !== '23505' || attempt === 4) throw error;
      }
    } catch (error) {
      console.error('[Zalo webhook] Save conversion failed', { code: error?.code, errorName: error?.name });
    }
  }

  const reply = formatReply(product, affiliateLink, trackingSaved);
  await sendReply(suggestLinking ? `${reply}\n\nNhắn riêng cho bot để liên kết và theo dõi hoa hồng ở những link bạn tạo sau đó.` : reply, 'shopee_conversion');
}

function logPayloadMetadata(context, body, payload, message) {
  const chat = message?.chat;
  const sender = message?.from;
  const text = typeof message?.text === 'string' ? message.text : '';
  const fields = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).slice(0, 30) : [];
  console.info('[Zalo webhook] Payload metadata', JSON.stringify({
    ...context,
    envelope: body === payload ? 'root' : 'result',
    bodyFields: fields(body),
    eventFields: fields(payload),
    messageFields: fields(message),
    chatFields: fields(chat),
    senderFields: fields(sender),
    chatIdType: typeof chat?.id,
    senderIdType: typeof sender?.id,
    sentAtMs: typeof message?.date === 'number' ? message.date : null,
    textLength: text.length,
    captionLength: typeof message?.caption === 'string' ? message.caption.length : 0,
    hasLink: typeof message?.link_url === 'string' || /https?:\/\//i.test(text),
  }));
}

/**
 * POST /api/zalo-webhook
 */
export async function POST(request) {
  const context = { requestId: crypto.randomUUID() };
  let stage = 'verify_secret';
  try {
    // --- 1. Verify secret token ---
    const secretToken = request.headers.get('x-bot-api-secret-token');
    const expectedSecret = process.env.ZALO_WEBHOOK_SECRET;

    if (expectedSecret && secretToken !== expectedSecret) {
      console.warn('[Zalo webhook] Invalid secret token', context);
      return NextResponse.json({ message: 'Unauthorized' }, { status: 403 });
    }

    // --- 2. Parse webhook body ---
    stage = 'parse_payload';
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      console.warn('[Zalo webhook] Invalid JSON payload', context);
      return NextResponse.json({ message: 'Invalid payload' }, { status: 400 });
    }

    const payload = body.result && typeof body.result === 'object' ? body.result : body;
    const { event_name, message } = payload;
    const isGroup = message?.chat?.chat_type === 'GROUP';
    Object.assign(context, {
      event: typeof event_name === 'string' ? event_name.slice(0, 100) : null,
      messageId: typeof message?.message_id === 'string' ? message.message_id.slice(0, 128) : null,
      messageType: typeof message?.message_type === 'string' ? message.message_type.slice(0, 50) : null,
      chatType: typeof message?.chat?.chat_type === 'string' ? message.chat.chat_type.slice(0, 50) : null,
      groupId: expectedSecret && isGroup && isZaloGroupId(message.chat.id) ? message.chat.id : null,
      senderIsBot: message?.from?.is_bot === true,
    });
    console.info('Zalo webhook body received', JSON.stringify(context));
    if (expectedSecret && process.env.ZALO_WEBHOOK_DEBUG === 'true') {
      logPayloadMetadata(context, body, payload, message);
    }

    if (!context.event || !message || typeof message !== 'object' || Array.isArray(message)) {
      console.warn('[Zalo webhook] Missing event or message', context);
      return NextResponse.json({ message: 'Invalid payload' }, { status: 400 });
    }

    const isUnsupported = event_name === 'message.unsupported.received';
    const isMessage = event_name === 'message.text.received';
    const isGroupLink = isGroup && event_name === 'message.link.received';
    const userText = typeof message.text === 'string' ? message.text.trim() : '';

    if (message.from?.is_bot || (!isUnsupported && !isMessage && !isGroupLink)) {
      console.info('[Zalo webhook] Event ignored', context);
      return NextResponse.json({ message: 'Ignored' });
    }

    const chatId = isGroup ? message.chat.id : message.from?.id || message.chat?.id;
    if (!chatId) {
      console.warn('[Zalo webhook] Missing chat ID', context);
      return NextResponse.json({ message: 'No chat ID' }, { status: 400 });
    }

    async function sendTrackedReply(text, source) {
      const delivery = await sendMessage(chatId, text);
      console.info('[Zalo] Text reply', {
        ...context,
        source,
        sent: delivery.ok,
        httpStatus: delivery.httpStatus,
        errorCode: delivery.errorCode,
        zaloReplyId: delivery.result?.message_id,
      });
    }

    async function replyToText(accountState, fallback) {
      const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
      if (expectedSecret && isMessage && userText && hasGeminiKey) {
        after(async () => {
          const reply = await getGeminiReply(userText, accountState, context.requestId);
          await sendTrackedReply(reply || fallback, reply ? 'gemini' : 'fallback');
        });
      } else {
        if (isMessage && userText) {
          console.warn('[Zalo] Gemini disabled', { ...context, hasGeminiKey, hasWebhookSecret: Boolean(expectedSecret) });
        }
        await sendTrackedReply(fallback, 'fallback');
      }
      return NextResponse.json({ message: 'Success' });
    }

    if (isGroup) {
      if (!expectedSecret) {
        console.warn('[Zalo webhook] Group webhook requires ZALO_WEBHOOK_SECRET', context);
        return NextResponse.json({ message: 'Unauthorized' }, { status: 403 });
      }
      if (!context.groupId) {
        console.warn('[Zalo webhook] Invalid group ID', context);
        return NextResponse.json({ message: 'Invalid group ID' }, { status: 400 });
      }
      if (!isGroupLink && (!isMessage || !userText)) return NextResponse.json({ message: 'Ignored' });

      stage = 'register_group';
      const db = createSupabaseAdmin();
      const displayName = typeof message.chat.title === 'string' ? message.chat.title.trim().slice(0, 160) : '';
      const { error } = await db
        .from('zalo_groups')
        .upsert({ chat_id: chatId, display_name: displayName || null }, { onConflict: 'chat_id', ignoreDuplicates: true });
      if (error?.code === 'PGRST205') {
        console.error('[Zalo webhook] Group table unavailable', {
          ...context,
          stage,
          code: error.code,
          table: 'public.zalo_groups',
          migration: '20261129000001_add_zalo_group_messaging.sql',
        });
        return NextResponse.json({ message: 'Group storage unavailable' }, { status: 503 });
      }
      if (error) throw error;
      console.info('[Zalo webhook] Group available', context);
      stage = 'reply_to_group';

      if (/kiểm tra nhóm$/iu.test(userText)) {
        await sendTrackedReply('Bot đã nhận được tin nhắn trong nhóm. Admin có thể chọn nhóm này trong mục Gửi tin Zalo.', 'group_check');
        return NextResponse.json({ message: 'Success' });
      }

      const linkFromCard = isGroupLink && typeof message.link_url === 'string' ? message.link_url : '';
      const shopeeUrl = findShopeeUrl(extractUrls(`${linkFromCard} ${userText}`));
      if (shopeeUrl) {
        stage = 'find_group_sender';
        const senderId = typeof message.from?.id === 'string' ? message.from.id : '';
        const { data: profile, error: profileError } = senderId
          ? await db.from('profiles').select('id').eq('zalo_id', senderId).maybeSingle()
          : { data: null, error: null };
        if (profileError) console.warn('[Zalo webhook] Group sender lookup failed', { ...context, code: profileError.code });

        after(() => convertAndReply({
          shopeeUrl,
          db,
          userId: profile?.id,
          sendReply: sendTrackedReply,
          suggestLinking: Boolean(senderId && !profileError && !profile),
        }));
        return NextResponse.json({ message: 'Success' });
      }

      if (isGroupLink) {
        await sendTrackedReply(NOT_SHOPEE_MESSAGE, 'group_unsupported_link');
        return NextResponse.json({ message: 'Success' });
      }

      if (isValidEmail(userText) || /^\d{6,10}$/.test(userText)) {
        await sendTrackedReply(GROUP_HELP_MESSAGE, 'group_help');
        return NextResponse.json({ message: 'Success' });
      }

      return await replyToText('group', GROUP_HELP_MESSAGE);
    }

    // --- 3. Auth checking ---
    stage = 'find_private_profile';
    // Look for existing user with this Zalo ID
    const { data: profiles, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .eq('zalo_id', chatId);

    if (profileError) throw profileError;
    const profile = profiles?.[0];

    // Look if they are in pending OTP state
    let pendingProfile = null;
    if (!profile) {
      const { data: pending, error: pendingError } = await supabaseAdmin
        .from('profiles')
        .select('id, email')
        .eq('zalo_id', `pending:${chatId}`);
      if (pendingError) throw pendingError;
      pendingProfile = pending?.[0];
    }

    stage = 'private_message';
    // --- 4. Unauthenticated Flow ---
    if (!profile) {

      // Sub-case: User is in pending OTP state
      if (pendingProfile) {
        // Bug #2 fix: Unsupported msg while pending → remind OTP (not NEED_AUTH)
        if (isUnsupported) {
          await sendMessage(chatId, `⚠️ Tôi không đọc được tin nhắn này.\n\nVui lòng nhập mã OTP đã gửi về email **${pendingProfile.email}**.\n\n(Hoặc nhập một địa chỉ email khác nếu bạn muốn thử lại).`);
          return NextResponse.json({ message: 'Success' });
        }

        // Bug #1 fix: User sends a new email while pending → clear old pending first
        if (isMessage && isValidEmail(userText)) {
          await supabaseAdmin.from('profiles').update({ zalo_id: null }).eq('id', pendingProfile.id);
          // Fall through to email flow below
        }
        // Check for OTP or other text
        else if (isMessage) {
          // Bug #4 fix: Strict OTP match — only pure digits, not substrings in URLs
          const otpMatch = userText.match(/^\d{6,10}$/);

          if (otpMatch) {
            const token = otpMatch[0];
            await sendMessage(chatId, '⏳ Đang xác minh mã OTP...');
            const { error } = await supabaseAdmin.auth.verifyOtp({
              email: pendingProfile.email,
              token: token,
              type: 'email'
            });

            if (error) {
              const { error: error2 } = await supabaseAdmin.auth.verifyOtp({
                email: pendingProfile.email,
                token: token,
                type: 'magiclink'
              });

              if (error2) {
                await sendMessage(chatId, `❌ Sai mã OTP hoặc mã đã hết hạn. Vui lòng nhập lại, hoặc gửi một email khác để bắt đầu lại.`);
                return NextResponse.json({ message: 'Success' });
              }
            }

            await supabaseAdmin.from('profiles').update({ zalo_id: chatId }).eq('id', pendingProfile.id);
            await sendMessage(chatId, `✅ Xác minh thành công!\nBạn đã liên kết Zalo ID với tài khoản **${pendingProfile.email}**.\n\n🎉 Bây giờ bạn đã có thể gửi link Shopee để tạo link Affiliate!`);
            return NextResponse.json({ message: 'Success' });
          } else {
            return await replyToText('pending', 'Vui lòng nhập mã OTP đã gửi về email của bạn, hoặc gửi một địa chỉ email khác để thử lại.');
          }
        }
      }

      // Email flow (handles both fresh users and users who just cleared pending)
      if (isMessage && isValidEmail(userText)) {
        const email = userText.toLowerCase();
        await sendChatAction(chatId);

        // Find existing profile with this email
        const { data: matchedProfiles } = await supabaseAdmin.from('profiles').select('id, zalo_id, email').eq('email', email);
        const targetProfile = matchedProfiles?.[0];

        if (targetProfile) {
          if (targetProfile.zalo_id && !targetProfile.zalo_id.startsWith('pending:')) {
            await sendMessage(chatId, `❌ Email **${email}** đã được liên kết với một tài khoản Zalo khác! Vui lòng sử dụng email khác.`);
            return NextResponse.json({ message: 'Success' });
          }

          await supabaseAdmin.from('profiles').update({ zalo_id: `pending:${chatId}` }).eq('id', targetProfile.id);
          const { error } = await supabaseAdmin.auth.signInWithOtp({ email });

          if (error) {
            await sendMessage(chatId, `❌ Lỗi gửi OTP: ${error.message}`);
          } else {
            await sendMessage(chatId, `📧 Hệ thống đã gửi một mã OTP đến email **${email}**.\n\nVui lòng kiểm tra hộp thư (và thư mục Spam) sau đó nhập mã OTP vào đây để xác nhận liên kết tài khoản.`);
          }
          return NextResponse.json({ message: 'Success' });
        } else {
          await sendMessage(chatId, '⏳ Email chưa đăng ký, hệ thống đang tự động tạo tài khoản mới...');

          const generatedPassword = Math.random().toString(36).slice(-8) + Math.random().toString(36).slice(-5);
          const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
            email: email,
            password: generatedPassword,
            email_confirm: true
          });

          if (authError) {
            await sendMessage(chatId, `❌ Lỗi tạo tài khoản: ${authError.message}`);
            return NextResponse.json({ message: 'Success' });
          }

          await new Promise(r => setTimeout(r, 1000));

          if (authData?.user) {
            await supabaseAdmin.from('profiles').update({ zalo_id: chatId }).eq('id', authData.user.id);
          }

          await sendMessage(chatId, `✅ Tự động tạo tài khoản và liên kết thành công!\n\n📧 Email: ${email}\n🔑 Mật khẩu: ${generatedPassword}\n\n💡 Bạn có thể dùng thông tin này để đăng nhập trên Web quản trị.\n\n🎉 Bây giờ bạn đã có thể gửi link Shopee!`);
          return NextResponse.json({ message: 'Success' });
        }
      }

      return await replyToText('unlinked', NEED_AUTH_MESSAGE);
    }

    // --- 5. Authenticated flow: User has a valid linked profile ---
    if (isUnsupported) {
      await sendMessage(chatId, UNSUPPORTED_MESSAGE_AUTHED);
      return NextResponse.json({ message: 'Success' });
    }

    // 5.1 Extract and find Shopee URL
    const urls = extractUrls(userText);
    if (urls.length === 0) {
      const withProtocol = 'https://' + userText;
      if (isValidShopeeUrl(withProtocol) || isShortLink(withProtocol)) {
        urls.push(withProtocol);
      }
    }

    if (urls.length === 0) {
      return await replyToText('linked', HELP_MESSAGE);
    }

    const shopeeUrl = findShopeeUrl(urls);
    if (!shopeeUrl) {
      await sendMessage(chatId, NOT_SHOPEE_MESSAGE);
      return NextResponse.json({ message: 'Success' });
    }

    stage = 'convert_private_link';
    await sendChatAction(chatId);
    await convertAndReply({ shopeeUrl, db: supabaseAdmin, userId: profile.id, sendReply: sendTrackedReply });

    return NextResponse.json({ message: 'Success' });
  } catch (error) {
    console.error('[Zalo webhook] Processing failed', { ...context, stage, code: error?.code, errorName: error?.name });
    return NextResponse.json({ message: 'Internal error' }, { status: 500 });
  }
}
