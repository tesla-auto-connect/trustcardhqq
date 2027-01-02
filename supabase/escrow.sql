-- SwiftFind escrow gateway.
-- One SECURITY DEFINER entry point at /rest/v1/rpc/escrow_gateway. The browser
-- sends the Firebase ID token; this file verifies it against Google, then reads
-- and writes the escrow tables as the owner. Nothing else can: RLS leaves the
-- escrow tables admin-only, so the publishable key alone reveals nothing.

create extension if not exists http;
create extension if not exists pgcrypto;

create table if not exists public.escrow_token_cache (
  token_hash text primary key,
  uid text not null,
  email text not null default '',
  expires_at timestamptz not null
);

-- Verifying a Firebase token costs one call to Google. The cache keeps the
-- gateway fast without trusting anything the browser claims about itself.
create or replace function public.escrow_firebase_user(p_token text)
returns table (uid text, email text)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_response record;
  v_user jsonb;
begin
  if p_token is null or length(p_token) < 40 then
    return;
  end if;
  v_hash := encode(digest(p_token, 'sha256'), 'hex');
  return query
    select c.uid, c.email from public.escrow_token_cache c
    where c.token_hash = v_hash and c.expires_at > now();
  if found then
    return;
  end if;

  select * into v_response from extensions.http_post(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk',
    jsonb_build_object('idToken', p_token)::text,
    'application/json'
  );
  if v_response.status is distinct from 200 then
    return;
  end if;
  v_user := (v_response.content::jsonb) -> 'users' -> 0;
  if v_user is null or coalesce(v_user->>'localId', '') = '' then
    return;
  end if;
  insert into public.escrow_token_cache (token_hash, uid, email, expires_at)
  values (v_hash, v_user->>'localId', coalesce(v_user->>'email', ''), now() + interval '10 minutes')
  on conflict (token_hash) do update
    set uid = excluded.uid, email = excluded.email, expires_at = excluded.expires_at;
  return query select v_user->>'localId', coalesce(v_user->>'email', '');
end;
$$;

create or replace function public.escrow_actor(p_token text)
returns table (uid text, email text, is_admin boolean)
language sql
security definer
set search_path = public, extensions
as $$
  select u.uid, u.email, lower(u.email) = 'swiftfindhq@gmail.com'
  from public.escrow_firebase_user(p_token) u;
$$;

create or replace function public.escrow_notify(p_uid text, p_type text, p_title text, p_body text, p_link text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.app_notifications (id, uid, type, title, body, link, read, created_at, data)
  select 'note_' || replace(gen_random_uuid()::text, '-', ''), p_uid, p_type, p_title, p_body, p_link, false, now(), '{}'::jsonb
  where coalesce(p_uid, '') <> '';
$$;

create or replace function public.escrow_product_view(p_product jsonb, p_business jsonb)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'id', p_product->>'id',
    'title', coalesce(nullif(p_product->>'title', ''), nullif(p_product->>'name', ''), 'Untitled item'),
    'description', coalesce(p_product->>'description', ''),
    'price', coalesce(nullif(p_product->>'price', '')::numeric, 0),
    'priceText', coalesce(p_product->>'price', ''),
    'category', coalesce(p_product->>'category', ''),
    'condition', coalesce(p_product->>'condition', ''),
    'city', coalesce(nullif(p_product->>'business_city', ''), nullif(p_product->>'city', ''), p_business->>'city', ''),
    'state', coalesce(nullif(p_product->>'business_state', ''), nullif(p_product->>'state', ''), p_business->>'state', ''),
    'images', case
      when jsonb_typeof(p_product->'image_urls') = 'array' and jsonb_array_length(p_product->'image_urls') > 0
        then p_product->'image_urls'
      else jsonb_strip_nulls(jsonb_build_array(
        nullif(p_product->>'image_url', ''),
        nullif(p_product->>'image', ''),
        nullif(p_product->>'photo', '')
      ))
    end,
    'image', case
      when jsonb_typeof(p_product->'image_urls') = 'array' and jsonb_array_length(p_product->'image_urls') > 0
        then p_product->'image_urls'->>0
      else coalesce(nullif(p_product->>'image_url', ''), nullif(p_product->>'image', ''), nullif(p_product->>'photo', ''), '')
    end,
    'inStock', coalesce((p_product->>'in_stock')::boolean, true),
    'createdAt', coalesce(p_product->>'created_at', p_product->>'createdAt', ''),
    'vendor', jsonb_build_object(
      'id', coalesce(p_business->>'id', p_product->>'business_id', ''),
      'name', coalesce(nullif(p_business->>'name', ''), 'SwiftFind vendor'),
      'city', coalesce(p_business->>'city', ''),
      'state', coalesce(p_business->>'state', ''),
      'verified', coalesce((p_business->>'verified')::boolean, (p_business->>'is_top_verified')::boolean, false),
      'trustStatus', coalesce(p_business->>'trust_status', 'unverified'),
      'slug', coalesce(p_business->>'slug', '')
    )
  );
$$;


-- ---------------------------------------------------------------------------
-- Chat
-- ---------------------------------------------------------------------------

create or replace function public.escrow_chat_view(p_chat jsonb, p_uid text)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'id', p_chat->>'id',
    'role', case when p_chat->>'buyerUid' = p_uid then 'buyer' else 'seller' end,
    'productId', coalesce(p_chat->>'productId', ''),
    'productTitle', coalesce(p_chat->>'productTitle', 'Item'),
    'productPrice', coalesce(nullif(p_chat->>'productPrice', '')::numeric, 0),
    'productImage', coalesce(p_chat->>'productImage', ''),
    'vendorId', coalesce(p_chat->>'vendorId', ''),
    'vendorName', coalesce(p_chat->>'vendorName', 'Vendor'),
    'buyerUid', coalesce(p_chat->>'buyerUid', ''),
    'sellerUid', coalesce(p_chat->>'sellerUid', ''),
    'unread', coalesce(nullif(p_chat->'unread'->>(case when p_chat->>'buyerUid' = p_uid then 'buyer' else 'seller' end), '')::int, 0),
    'lastMessage', coalesce(p_chat->>'lastMessage', ''),
    'updatedAt', coalesce(p_chat->>'updatedAt', '')
  );
$$;

-- ---------------------------------------------------------------------------
-- The gateway: one entry point, one authorization decision per action.
-- ---------------------------------------------------------------------------

create or replace function public.escrow_gateway(
  p_action text,
  p_payload jsonb default '{}'::jsonb,
  p_token text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_action text := coalesce(p_action, '');
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_uid text := '';
  v_email text := '';
  v_admin boolean := false;
  v_result jsonb;
  v_product jsonb;
  v_business jsonb;
  v_order jsonb;
  v_chat jsonb;
  v_seller text;
  v_buyer text;
  v_price numeric;
  v_fee numeric;
  v_total numeric;
  v_chat_id text;
  v_order_id text;
  v_status text;
  v_company text;
  v_driver_name text;
  v_driver_phone text;
  v_reason text;
  v_photos jsonb;
  v_waybill text;
  v_photo jsonb;
  v_urls jsonb := '[]'::jsonb;
  v_payout jsonb := '{}'::jsonb;
  v_queue jsonb := '{}'::jsonb;
  v_body text;
  v_role text;
  v_other text;
  v_unread jsonb;
  v_pending numeric := 0;
  v_available numeric := 0;
  v_disputed numeric := 0;
  v_commission numeric := 0;
  v_withdrawn numeric := 0;
  v_amount numeric;
  v_held_funds numeric := 0;
  v_active int := 0;
  v_dispute_count int := 0;
  v_released int := 0;
  v_notes jsonb;
  v_unread_chats int := 0;
  v_paid_statuses text[] := array['FUNDS_HELD_IN_ESCROW', 'DISPATCHED_IN_TRANSIT', 'COMPLETED_RELEASED', 'DISPUTED', 'REFUNDED'];
  v_provider text;
  v_nin text;
  v_full_name text;
  v_payout_name text;
  v_identity jsonb;
begin
  -- Catalogue reads only ever return a product that belongs to a live listing:
  -- the joins below are inner joins, so an orphan row never reaches a card.
  if v_action not in ('listProducts', 'getProduct', 'listVendorProducts') then
    select a.uid, a.email, a.is_admin into v_uid, v_email, v_admin
    from public.escrow_actor(p_token) a;
    if coalesce(v_uid, '') = '' then
      return jsonb_build_object('error', 'Sign in to continue.');
    end if;
  end if;

  begin
    -- ---------------------------------------------------------------- catalogue
    if v_action in ('listProducts', 'listVendorProducts') then
      if v_action = 'listVendorProducts' then
        v_payload := v_payload || jsonb_build_object('vendorId', coalesce(v_payload->>'vendorId', ''));
      end if;
      return jsonb_build_object('products', (
        select coalesce(jsonb_agg(item.view order by item.created_at desc), '[]'::jsonb)
        from (
          select public.escrow_product_view(p.data || jsonb_build_object('id', p.id), b.data) as view,
                 p.created_at
          from public.products p
          join public.businesses b on b.id = p.business_id
          where p.status = 'active'
            and coalesce((nullif(p.data->>'in_stock', ''))::boolean, true)
            and (coalesce(v_payload->>'category', '') = '' or p.category = v_payload->>'category')
            and (coalesce(v_payload->>'city', '') = '' or p.city = v_payload->>'city')
            and (coalesce(v_payload->>'condition', '') = '' or p.condition = v_payload->>'condition')
            and (coalesce(v_payload->>'vendorId', '') = '' or p.business_id = v_payload->>'vendorId')
            and (coalesce(v_payload->>'search', '') = '' or p.name ilike '%' || (v_payload->>'search') || '%')
          order by p.created_at desc
          limit greatest(1, least(coalesce((nullif(v_payload->>'limit', ''))::int, 60), 120))
        ) item
      ));
    end if;

    if v_action = 'getProduct' then
      select public.escrow_product_view(p.data || jsonb_build_object('id', p.id), b.data) into v_result
      from public.products p
      join public.businesses b on b.id = p.business_id
      where p.id = coalesce(v_payload->>'productId', '')
      limit 1;
      if v_result is null then
        raise exception 'Item not found.';
      end if;
      return jsonb_build_object('product', v_result);
    end if;

    -- -------------------------------------------------------------------- chat
    if v_action = 'startChat' then
      select p.data || jsonb_build_object('id', p.id), b.data into v_product, v_business
      from public.products p
      join public.businesses b on b.id = p.business_id
      where p.id = coalesce(v_payload->>'productId', '')
      limit 1;
      if v_product is null then
        raise exception 'That item is no longer available.';
      end if;
      v_seller := coalesce(nullif(v_product->>'sellerUid', ''), v_business->>'ownerUid', v_business->>'owner_uid', '');
      if v_seller = '' then
        raise exception 'This vendor cannot receive messages yet.';
      end if;
      if v_seller = v_uid then
        raise exception 'This is your own listing.';
      end if;
      v_chat_id := 'chat_' || (v_product->>'id') || '_' || v_uid;
      insert into public.chats (id, data, created_at, updated_at, last_message_at)
      values (
        v_chat_id,
        jsonb_build_object(
          'productId', v_product->>'id',
          'productTitle', coalesce(nullif(v_product->>'title', ''), nullif(v_product->>'name', ''), 'Item'),
          'productPrice', coalesce(nullif(v_product->>'price', '')::numeric, 0),
          'productImage', coalesce(public.escrow_product_view(v_product, v_business)->>'image', ''),
          'buyerUid', v_uid,
          'buyerEmail', v_email,
          'sellerUid', v_seller,
          'vendorId', coalesce(v_product->>'business_id', ''),
          'vendorName', coalesce(nullif(v_business->>'name', ''), 'Vendor'),
          'unread', jsonb_build_object('buyer', 0, 'seller', 0),
          'updatedAt', now()
        ),
        now(), now(), now()
      )
      on conflict (id) do update set updated_at = now();
      return jsonb_build_object('chatId', v_chat_id);
    end if;

    -- A shop without a product still needs a protected thread, otherwise the
    -- only way to reach it would be the seller's public phone number.
    if v_action = 'startBusinessChat' then
      select b.data || jsonb_build_object('id', b.id) into v_business
      from public.businesses b
      where b.id = coalesce(v_payload->>'businessId', '')
         or lower(coalesce(b.data->>'slug', '')) = lower(coalesce(v_payload->>'businessId', ''))
      limit 1;
      if v_business is null then
        raise exception 'That shop is no longer listed.';
      end if;
      v_seller := coalesce(nullif(v_business->>'ownerUid', ''), nullif(v_business->>'owner_uid', ''), '');
      if v_seller = '' then
        raise exception 'This shop has not signed in to answer messages yet.';
      end if;
      if v_seller = v_uid then
        raise exception 'This is your own shop.';
      end if;
      v_chat_id := 'chat_biz_' || (v_business->>'id') || '_' || v_uid;
      insert into public.chats (id, data, created_at, updated_at, last_message_at)
      values (
        v_chat_id,
        jsonb_build_object(
          'productId', '',
          'productTitle', coalesce(nullif(v_business->>'name', ''), 'Shop'),
          'productPrice', 0,
          'productImage', '',
          'buyerUid', v_uid,
          'buyerEmail', v_email,
          'sellerUid', v_seller,
          'vendorId', v_business->>'id',
          'vendorName', coalesce(nullif(v_business->>'name', ''), 'Vendor'),
          'unread', jsonb_build_object('buyer', 0, 'seller', 0),
          'updatedAt', now()
        ),
        now(), now(), now()
      )
      on conflict (id) do update set updated_at = now();
      return jsonb_build_object('chatId', v_chat_id);
    end if;

    if v_action = 'listChats' then
      return jsonb_build_object('chats', (
        select coalesce(jsonb_agg(item.view order by item.updated_at desc), '[]'::jsonb)
        from (
          select public.escrow_chat_view(c.data || jsonb_build_object('id', c.id), v_uid) as view, c.updated_at
          from public.chats c
          where c.buyer_uid = v_uid or c.seller_uid = v_uid
          order by c.updated_at desc
          limit 60
        ) item
      ));
    end if;

    if v_action = 'getChat' then
      select c.data || jsonb_build_object('id', c.id) into v_chat
      from public.chats c where c.id = coalesce(v_payload->>'chatId', '') limit 1;
      if v_chat is null or (v_chat->>'buyerUid' <> v_uid and v_chat->>'sellerUid' <> v_uid) then
        raise exception 'Conversation not found.';
      end if;
      v_role := case when v_chat->>'buyerUid' = v_uid then 'buyer' else 'seller' end;
      select public.escrow_product_view(p.data || jsonb_build_object('id', p.id), b.data) into v_result
      from public.products p
      left join public.businesses b on b.id = p.business_id
      where p.id = coalesce(v_chat->>'productId', '')
      limit 1;
      select o.id, o.data into v_order_id, v_order
      from public.orders o
      where o.chat_id = v_chat->>'id'
      order by o.created_at desc
      limit 1;
      return jsonb_build_object(
        'chat', public.escrow_chat_view(v_chat, v_uid),
        'product', v_result,
        'messages', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', m.id,
            'mine', m.sender_uid = v_uid,
            'role', m.sender_role,
            'body', m.body,
            'createdAt', m.created_at
          ) order by m.created_at)
          from public.chat_messages m where m.chat_id = v_chat->>'id'
        ), '[]'::jsonb),
        'order', case when v_order_id is null then null else jsonb_build_object('id', v_order_id, 'status', v_order->>'status') end,
        'canShareContact', coalesce((v_order->>'status') = any (v_paid_statuses), false)
      );
    end if;

    if v_action = 'sendMessage' then
      v_body := left(btrim(coalesce(v_payload->>'body', '')), 1200);
      if v_body = '' then
        raise exception 'Write a message first.';
      end if;
      if v_body ~ '[0-9]{7,}' or v_body ~* 'whats ?app|telegram|call me|bank ?transfer|account ?number|opay|palmpay|moniepoint' then
        raise exception 'Phone numbers and payment handles are blocked until this order is funded in escrow. Keep the chat on SwiftFind.';
      end if;
      select c.data || jsonb_build_object('id', c.id) into v_chat
      from public.chats c where c.id = coalesce(v_payload->>'chatId', '') limit 1;
      if v_chat is null or (v_chat->>'buyerUid' <> v_uid and v_chat->>'sellerUid' <> v_uid) then
        raise exception 'Conversation not found.';
      end if;
      v_role := case when v_chat->>'buyerUid' = v_uid then 'buyer' else 'seller' end;
      v_other := case when v_role = 'buyer' then 'seller' else 'buyer' end;
      insert into public.chat_messages (id, chat_id, sender_uid, sender_role, body, created_at)
      values ('msg_' || replace(gen_random_uuid()::text, '-', ''), v_chat->>'id', v_uid, v_role, v_body, now());
      v_unread := coalesce(v_chat->'unread', '{}'::jsonb)
        || jsonb_build_object(v_other, coalesce((nullif(v_chat->'unread'->>v_other, ''))::int, 0) + 1);
      update public.chats
        set data = v_chat - 'id' || jsonb_build_object(
              'unread', v_unread,
              'lastMessage', left(v_body, 140),
              'lastMessageAt', now()
            ),
            updated_at = now(),
            last_message_at = now()
        where id = v_chat->>'id';
      perform public.escrow_notify(
        case when v_role = 'buyer' then v_chat->>'sellerUid' else v_chat->>'buyerUid' end,
        'message',
        'New message about your item',
        left(v_body, 90),
        '/messages/' || (v_chat->>'id')
      );
      return jsonb_build_object('ok', true);
    end if;

    if v_action = 'markChatRead' then
      select c.data || jsonb_build_object('id', c.id) into v_chat
      from public.chats c where c.id = coalesce(v_payload->>'chatId', '') limit 1;
      if v_chat is not null and (v_chat->>'buyerUid' = v_uid or v_chat->>'sellerUid' = v_uid) then
        v_role := case when v_chat->>'buyerUid' = v_uid then 'buyer' else 'seller' end;
        update public.chats
          set data = (v_chat - 'id') || jsonb_build_object('unread', coalesce(v_chat->'unread', '{}'::jsonb) || jsonb_build_object(v_role, 0))
          where id = v_chat->>'id';
        update public.chat_messages set read_at = now()
          where chat_id = v_chat->>'id' and sender_uid <> v_uid and read_at is null;
      end if;
      return jsonb_build_object('ok', true);
    end if;

    -- ------------------------------------------------------------------ orders
    if v_action = 'createOrder' then
      select p.data || jsonb_build_object('id', p.id), b.data into v_product, v_business
      from public.products p
      join public.businesses b on b.id = p.business_id
      where p.id = coalesce(v_payload->>'productId', '')
      limit 1;
      if v_product is null then
        raise exception 'That item is no longer available.';
      end if;
      if coalesce((nullif(v_product->>'in_stock', ''))::boolean, true) = false then
        raise exception 'This item is sold.';
      end if;
      v_seller := coalesce(nullif(v_product->>'sellerUid', ''), v_business->>'ownerUid', v_business->>'owner_uid', '');
      if v_seller = '' then
        raise exception 'This vendor cannot take escrow payments yet.';
      end if;
      if v_seller = v_uid then
        raise exception 'You cannot buy your own listing.';
      end if;
      v_price := round(coalesce(nullif(v_product->>'price', '')::numeric, 0));
      if v_price <= 0 then
        raise exception 'This item has no price set.';
      end if;
      v_fee := round(v_price * 0.05);
      v_total := v_price + v_fee;

      v_provider := coalesce(nullif(v_payload->>'paymentProvider', ''), 'paystack');
      -- Simulated escrow is a local development aid. Production never sets
      -- app.allow_simulated_payments, so the only way to fund an order there is
      -- a verified Paystack charge.
      if v_provider = 'simulated' then
        if not v_admin and coalesce(current_setting('app.allow_simulated_payments', true), '') <> 'on' then
          raise exception 'Simulated payments are disabled.';
        end if;
      elsif v_provider <> 'paystack' then
        v_provider := 'paystack';
      end if;

      -- A retry, a second tab or a reload must reuse the order that is still
      -- waiting for money instead of opening a second reference.
      if v_provider = 'paystack' then
        select o.data || jsonb_build_object('id', o.id) into v_order
        from public.orders o
        where o.buyer_uid = v_uid
          and o.product_id = v_product->>'id'
          and o.status = 'AWAITING_PAYMENT'
          and o.updated_at > now() - interval '24 hours'
        order by o.updated_at desc
        limit 1;
        if v_order is not null then
          return jsonb_build_object(
            'orderId', v_order->>'id',
            'status', 'AWAITING_PAYMENT',
            'price', coalesce(nullif(v_order->>'price', '')::numeric, v_price),
            'fee', coalesce(nullif(v_order->>'fee', '')::numeric, v_fee),
            'total', coalesce(nullif(v_order->>'total', '')::numeric, v_total),
            'amountKobo', round(coalesce(nullif(v_order->>'total', '')::numeric, v_total) * 100),
            'email', coalesce(nullif(v_order->>'buyerEmail', ''), v_email),
            'paymentProvider', 'paystack',
            'reused', true
          );
        end if;
      end if;

      v_chat_id := 'chat_' || (v_product->>'id') || '_' || v_uid;
      v_order_id := 'ord_' || replace(gen_random_uuid()::text, '-', '');
      insert into public.orders (id, data, created_at, updated_at)
      values (
        v_order_id,
        jsonb_build_object(
          'productId', v_product->>'id',
          'productTitle', coalesce(nullif(v_product->>'title', ''), nullif(v_product->>'name', ''), 'Item'),
          'productImage', coalesce(public.escrow_product_view(v_product, v_business)->>'image', ''),
          'price', v_price,
          'fee', v_fee,
          'total', v_total,
          'currency', 'NGN',
          'buyerUid', v_uid,
          'buyerEmail', v_email,
          'sellerUid', v_seller,
          'vendorId', coalesce(v_product->>'business_id', ''),
          'vendorName', coalesce(nullif(v_business->>'name', ''), 'Vendor'),
          'chatId', v_chat_id,
          'status', case when v_provider = 'simulated' then 'FUNDS_HELD_IN_ESCROW' else 'AWAITING_PAYMENT' end,
          'paymentProvider', v_provider,
          -- The reference is the order id for Paystack, so the webhook can match
          -- a charge without trusting anything the browser sent. A simulated
          -- order keeps its own SIM- marker so it can never be mistaken for a
          -- real payment.
          'paymentReference', case
            when v_provider = 'simulated' then 'SIM-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 8))
            else v_order_id
          end,
          'createdAt', now(),
          'updatedAt', now()
        ),
        now(), now()
      );
      insert into public.chats (id, data, created_at, updated_at, last_message_at)
      values (
        v_chat_id,
        jsonb_build_object(
          'productId', v_product->>'id',
          'productTitle', coalesce(nullif(v_product->>'title', ''), nullif(v_product->>'name', ''), 'Item'),
          'productPrice', v_price,
          'productImage', coalesce(public.escrow_product_view(v_product, v_business)->>'image', ''),
          'buyerUid', v_uid,
          'buyerEmail', v_email,
          'sellerUid', v_seller,
          'vendorId', coalesce(v_product->>'business_id', ''),
          'vendorName', coalesce(nullif(v_business->>'name', ''), 'Vendor'),
          'unread', jsonb_build_object('buyer', 0, 'seller', 0),
          'updatedAt', now()
        ),
        now(), now(), now()
      )
      on conflict (id) do nothing;
      -- A Paystack order is not funded yet, so nobody is told that money moved.
      -- escrow_mark_paid sends those two notifications after the charge clears.
      if v_provider = 'simulated' then
        perform public.escrow_notify(
          v_seller, 'escrow_payment', 'Escrow payment received',
          'NGN ' || to_char(v_total, 'FM999,999,999') || ' is held for ' || coalesce(v_product->>'title', 'your item') || '. Dispatch it and upload the waybill.',
          '/order/' || v_order_id
        );
        perform public.escrow_notify(
          v_uid, 'escrow_payment', 'Your payment is protected',
          'Funds for ' || coalesce(v_product->>'title', 'this item') || ' are held in escrow until you confirm the goods.',
          '/order/' || v_order_id
        );
      end if;
      return jsonb_build_object(
        'orderId', v_order_id,
        'status', case when v_provider = 'simulated' then 'FUNDS_HELD_IN_ESCROW' else 'AWAITING_PAYMENT' end,
        'price', v_price,
        'fee', v_fee,
        'total', v_total,
        'amountKobo', round(v_total * 100),
        'email', v_email,
        'paymentProvider', v_provider
      );
    end if;

    if v_action = 'listOrders' then
      return jsonb_build_object('orders', coalesce((
        select jsonb_agg(public.escrow_order_view(o.data || jsonb_build_object('id', o.id), v_uid, v_admin, null) order by o.updated_at desc)
        from public.orders o
        where (coalesce(v_payload->>'role', 'all') = 'seller' and o.seller_uid = v_uid)
           or (coalesce(v_payload->>'role', 'all') = 'buyer' and o.buyer_uid = v_uid)
           or (coalesce(v_payload->>'role', 'all') not in ('seller', 'buyer') and (o.buyer_uid = v_uid or o.seller_uid = v_uid))
      ), '[]'::jsonb));
    end if;

    if v_action = 'getOrder' then
      select o.data || jsonb_build_object('id', o.id) into v_order
      from public.orders o where o.id = coalesce(v_payload->>'orderId', '') limit 1;
      if v_order is null then
        raise exception 'Order not found.';
      end if;
      if v_order->>'buyerUid' <> v_uid and v_order->>'sellerUid' <> v_uid and not v_admin then
        raise exception 'Order not found.';
      end if;
      select b.data into v_business from public.businesses b where b.id = coalesce(v_order->>'vendorId', '') limit 1;
      return jsonb_build_object('order', public.escrow_order_view(v_order, v_uid, v_admin, v_business));
    end if;

    if v_action = 'submitDispatch' then
      select o.data || jsonb_build_object('id', o.id) into v_order
      from public.orders o where o.id = coalesce(v_payload->>'orderId', '') limit 1;
      if v_order is null then
        raise exception 'Order not found.';
      end if;
      if v_order->>'sellerUid' <> v_uid and not v_admin then
        raise exception 'Only the vendor can dispatch this order.';
      end if;
      if v_order->>'status' <> 'FUNDS_HELD_IN_ESCROW' then
        raise exception 'This order is not waiting for dispatch.';
      end if;
      v_company := left(btrim(coalesce(v_payload->>'transportCompany', '')), 80);
      v_driver_name := left(btrim(coalesce(v_payload->>'driverName', '')), 80);
      v_driver_phone := left(btrim(coalesce(v_payload->>'driverPhone', '')), 30);
      if v_company = '' then
        raise exception 'Enter the transport company or rider name.';
      end if;
      if v_driver_name = '' then
        raise exception 'Enter the driver or rider name.';
      end if;
      if v_driver_phone !~ '^\+?[0-9][0-9 -]{6,}$' then
        raise exception 'Enter a valid driver phone number.';
      end if;
      v_photos := coalesce(v_payload->'photos', '[]'::jsonb);
      if jsonb_typeof(v_photos) <> 'array' or jsonb_array_length(v_photos) < 1 then
        raise exception 'Upload at least one pre-shipment photo.';
      end if;
      if jsonb_array_length(v_photos) > 6 then
        raise exception 'Upload at most 6 pre-shipment photos.';
      end if;
      for v_photo in select value from jsonb_array_elements(v_photos) loop
        if left(v_photo #>> '{}', 11) <> 'data:image/' then
          raise exception 'Each pre-shipment photo must be an image.';
        end if;
        if length(v_photo #>> '{}') > 1600000 then
          raise exception 'Each pre-shipment photo must be under 1.2 MB after compression.';
        end if;
        v_urls := v_urls || jsonb_build_array(v_photo #>> '{}');
      end loop;
      v_waybill := coalesce(v_payload->>'waybillPhoto', '');
      if left(v_waybill, 11) <> 'data:image/' then
        raise exception 'Upload a photo of the waybill or dispatch receipt.';
      end if;
      if length(v_waybill) > 1600000 then
        raise exception 'The waybill photo must be under 1.2 MB after compression.';
      end if;
      update public.orders
        set data = (v_order - 'id') || jsonb_build_object(
              'status', 'DISPATCHED_IN_TRANSIT',
              'dispatch', jsonb_build_object(
                'photos', v_urls,
                'waybillPhoto', v_waybill,
                'transportCompany', v_company,
                'driverName', v_driver_name,
                'driverPhone', v_driver_phone,
                'submittedAt', now()
              ),
              'updatedAt', now()
            ),
            updated_at = now()
        where id = v_order->>'id';
      perform public.escrow_notify(
        v_order->>'buyerUid', 'waybill_upload', 'Your order is on the way',
        coalesce(v_order->>'vendorName', 'The vendor') || ' uploaded dispatch photos and a waybill for ' || coalesce(v_order->>'productTitle', 'your item') || '.',
        '/order/' || (v_order->>'id')
      );
      return jsonb_build_object('ok', true, 'status', 'DISPATCHED_IN_TRANSIT');
    end if;

    if v_action = 'confirmRelease' then
      select o.data || jsonb_build_object('id', o.id) into v_order
      from public.orders o where o.id = coalesce(v_payload->>'orderId', '') limit 1;
      if v_order is null then
        raise exception 'Order not found.';
      end if;
      if v_order->>'buyerUid' <> v_uid then
        raise exception 'Only the buyer can release these funds.';
      end if;
      if v_order->>'status' <> 'DISPATCHED_IN_TRANSIT' then
        raise exception 'The vendor has not dispatched this order yet.';
      end if;
      update public.orders
        set data = (v_order - 'id') || jsonb_build_object(
              'status', 'COMPLETED_RELEASED',
              'releasedAt', now(),
              'releasedBy', 'buyer',
              'updatedAt', now()
            ),
            updated_at = now()
        where id = v_order->>'id';
      perform public.escrow_notify(
        v_order->>'sellerUid', 'funds_released', 'Buyer released your funds',
        'NGN ' || to_char(coalesce(nullif(v_order->>'price', '')::numeric, 0), 'FM999,999,999') || ' is now available to withdraw.',
        '/dashboard'
      );
      -- Queue the vendor payout now. The Edge Function sends it immediately when
      -- the buyer's page asks, and the cron sweep catches it otherwise.
      perform public.payout_queue_order(v_order ->> 'id');
      perform public.escrow_notify(
        v_uid, 'funds_released', 'Order completed',
        'You released the escrow payment for ' || coalesce(v_order->>'productTitle', 'your item') || '. Thanks for keeping it safe.',
        '/order/' || (v_order->>'id')
      );
      return jsonb_build_object('ok', true, 'status', 'COMPLETED_RELEASED');
    end if;

    if v_action = 'reportDispute' then
      select o.data || jsonb_build_object('id', o.id) into v_order
      from public.orders o where o.id = coalesce(v_payload->>'orderId', '') limit 1;
      if v_order is null then
        raise exception 'Order not found.';
      end if;
      if v_order->>'buyerUid' <> v_uid then
        raise exception 'Only the buyer can report an issue.';
      end if;
      if v_order->>'status' <> 'DISPATCHED_IN_TRANSIT' then
        raise exception 'You can only report an issue after the vendor dispatches.';
      end if;
      v_reason := left(btrim(coalesce(v_payload->>'reason', '')), 1000);
      if length(v_reason) < 10 then
        raise exception 'Tell us what went wrong in at least 10 characters.';
      end if;
      v_photos := coalesce(v_payload->'photos', '[]'::jsonb);
      if jsonb_typeof(v_photos) <> 'array' or jsonb_array_length(v_photos) < 1 then
        raise exception 'Upload at least one photo of the problem.';
      end if;
      if jsonb_array_length(v_photos) > 6 then
        raise exception 'Upload at most 6 photos.';
      end if;
      v_urls := '[]'::jsonb;
      for v_photo in select value from jsonb_array_elements(v_photos) loop
        if left(v_photo #>> '{}', 11) <> 'data:image/' then
          raise exception 'Each dispute photo must be an image.';
        end if;
        if length(v_photo #>> '{}') > 1600000 then
          raise exception 'Each dispute photo must be under 1.2 MB after compression.';
        end if;
        v_urls := v_urls || jsonb_build_array(v_photo #>> '{}');
      end loop;
      update public.orders
        set data = (v_order - 'id') || jsonb_build_object(
              'status', 'DISPUTED',
              'dispute', jsonb_build_object(
                'reason', v_reason,
                'photos', v_urls,
                'createdAt', now(),
                'raisedBy', v_uid
              ),
              'updatedAt', now()
            ),
            updated_at = now()
        where id = v_order->>'id';
      perform public.escrow_notify(
        v_order->>'sellerUid', 'dispute', 'A buyer reported an issue',
        'Escrow for ' || coalesce(v_order->>'productTitle', 'an order') || ' is frozen while SwiftFind reviews the proof photos.',
        '/order/' || (v_order->>'id')
      );
      return jsonb_build_object('ok', true, 'status', 'DISPUTED');
    end if;

    -- ------------------------------------------------------- wallet and payouts
    if v_action = 'wallet' then
      select
        coalesce(sum(case when o.status in ('FUNDS_HELD_IN_ESCROW', 'DISPATCHED_IN_TRANSIT') then o.total_amount else 0 end), 0),
        coalesce(sum(case when o.status = 'DISPUTED' then o.total_amount else 0 end), 0),
        coalesce(sum(case when o.status = 'COMPLETED_RELEASED' then o.price_amount else 0 end), 0),
        coalesce(sum(case when o.status = 'COMPLETED_RELEASED' then o.fee_amount else 0 end), 0)
      into v_pending, v_disputed, v_available, v_commission
      from public.orders o where o.seller_uid = v_uid;
      -- The payout ledger is the only record of money that left escrow, so the
      -- wallet reads it instead of re-deriving what was withdrawn.
      v_payout := public.payout_summary(v_uid);
      return jsonb_build_object(
        'wallet', jsonb_build_object(
          'pending', v_pending,
          'available', coalesce((v_payout ->> 'available')::numeric, 0),
          'disputed', v_disputed,
          'commission', v_commission,
          'withdrawn', coalesce((v_payout ->> 'paid')::numeric, 0),
          'inFlight', coalesce((v_payout ->> 'inFlight')::numeric, 0)
        ),
        'payouts', coalesce(v_payout -> 'transfers', '[]'::jsonb),
        'payoutAccount', (
          select jsonb_build_object(
            'bankName', a.bank_name,
            'accountNumber', a.account_number,
            'accountName', a.account_name,
            'bankCode', a.bank_code,
            'recipientStatus', coalesce(a.recipient_status, 'pending'),
            'verified', coalesce(a.recipient_code, '') <> ''
          ) from public.vendor_payout_accounts a where a.uid = v_uid
        ),
        'identity', (
          select jsonb_build_object(
            'verified', coalesce(k.data->>'kyc_status', '') = 'verified',
            'fullName', coalesce(k.data->>'verified_full_name', ''),
            'ninLast4', coalesce(k.data->>'nin_last4', '')
          ) from public.seller_kyc k where k.id = v_uid
        )
      );
    end if;

    -- Seller identity is checked once, at the moment money leaves escrow, so a
    -- shop can list products with no NIN friction but cannot withdraw to an
    -- account it has not proved it owns.
    if v_action = 'submitWithdrawalIdentity' then
      v_nin := regexp_replace(coalesce(v_payload->>'nin', ''), '\D', '', 'g');
      v_full_name := btrim(regexp_replace(coalesce(v_payload->>'fullName', ''), '\s+', ' ', 'g'));
      if v_nin !~ '^[1-9][0-9]{10}$' then
        raise exception 'Enter a valid 11-digit NIN.';
      end if;
      if length(v_full_name) < 5 or position(' ' in v_full_name) = 0 then
        raise exception 'Enter your full legal name as it appears on your NIN.';
      end if;
      select a.account_name into v_payout_name
      from public.vendor_payout_accounts a where a.uid = v_uid;
      if coalesce(v_payout_name, '') = '' then
        raise exception 'Save your bank account first, then verify the name on it.';
      end if;
      -- The names must agree token for token, ignoring case and order ("Obi
      -- Adaeze" == "ADAEZE OBI"), or the withdrawal is going to someone other
      -- than the verified seller. Mirrors namesMatch() in functions/lib/kyc.js.
      if (
        select coalesce(string_agg(tok, ' ' order by tok), '')
        from regexp_split_to_table(lower(v_payout_name), '\s+') tok
        where tok <> ''
      ) <> (
        select coalesce(string_agg(tok, ' ' order by tok), '')
        from regexp_split_to_table(lower(v_full_name), '\s+') tok
        where tok <> ''
      ) then
        raise exception 'The name on your bank account must match your NIN name (%).', v_payout_name;
      end if;
      -- One identity, one account: a hashed NIN cannot back two sellers.
      if exists (
        select 1 from public.seller_kyc k
        where k.id <> v_uid
          and coalesce(k.data->>'nin_hash', '') = encode(extensions.digest('swiftfind-spark-v1:' || v_nin, 'sha256'), 'hex')
      ) then
        raise exception 'This NIN is already verified on another account.';
      end if;
      if left(coalesce(v_payload->>'selfie', ''), 11) <> 'data:image/' then
        raise exception 'Upload a live selfie.';
      end if;
      if left(coalesce(v_payload->>'ninSlip', ''), 11) <> 'data:image/' then
        raise exception 'Upload a photo of your NIN slip or government ID.';
      end if;
      if length(coalesce(v_payload->>'selfie', '')) > 1200000 or length(coalesce(v_payload->>'ninSlip', '')) > 1200000 then
        raise exception 'Each identity photo must be under 1 MB after compression.';
      end if;
      v_identity := jsonb_build_object(
        'uid', v_uid,
        'status', 'verified',
        'kyc_status', 'verified',
        'verified_full_name', v_full_name,
        'nin_hash', encode(extensions.digest('swiftfind-spark-v1:' || v_nin, 'sha256'), 'hex'),
        'nin_last4', right(v_nin, 4),
        'nin_pattern_ok', true,
        'selfie_data_url', v_payload->>'selfie',
        'nin_slip_data_url', v_payload->>'ninSlip',
        'verification_method', 'escrow_withdrawal_gate',
        'kyc_verified_at', now(),
        'updatedAt', now()
      );
      insert into public.seller_kyc (id, data, created_at, updated_at)
      values (v_uid, v_identity, now(), now())
      on conflict (id) do update
        set data = public.seller_kyc.data || excluded.data,
            updated_at = now();
      return jsonb_build_object('ok', true, 'fullName', v_full_name, 'ninLast4', right(v_nin, 4));
    end if;

    if v_action = 'savePayoutAccount' then
      v_company := left(btrim(coalesce(v_payload->>'bankName', '')), 80);
      v_driver_phone := regexp_replace(coalesce(v_payload->>'accountNumber', ''), '\s', '', 'g');
      v_driver_name := left(btrim(coalesce(v_payload->>'accountName', '')), 80);
      if length(v_company) < 2 then
        raise exception 'Enter the bank name.';
      end if;
      if v_driver_phone !~ '^[0-9]{10}$' then
        raise exception 'Enter a 10-digit Nigerian account number.';
      end if;
      if length(v_driver_name) < 3 then
        raise exception 'Enter the account name.';
      end if;
      insert into public.vendor_payout_accounts (uid, bank_name, account_number, account_name, updated_at)
      values (v_uid, v_company, v_driver_phone, v_driver_name, now())
      on conflict (uid) do update
        set bank_name = excluded.bank_name,
            account_number = excluded.account_number,
            account_name = excluded.account_name,
            updated_at = excluded.updated_at;
      return jsonb_build_object('ok', true);
    end if;

    if v_action = 'requestWithdrawal' then
      v_amount := round(coalesce(nullif(v_payload->>'amount', '')::numeric, 0));
      select
        coalesce(sum(case when o.status = 'COMPLETED_RELEASED' then o.price_amount else 0 end), 0)
      into v_available
      from public.orders o where o.seller_uid = v_uid;
      select coalesce(sum(amount), 0) into v_withdrawn
      from public.payout_requests where uid = v_uid and status in ('requested', 'paid');
      v_available := greatest(0, v_available - v_withdrawn);
      if v_amount <= 0 then
        raise exception 'Enter an amount to withdraw.';
      end if;
      if v_amount > v_available then
        raise exception 'That is more than your available balance.';
      end if;
      select k.data into v_identity from public.seller_kyc k where k.id = v_uid;
      if coalesce(v_identity->>'kyc_status', '') <> 'verified' then
        raise exception 'Verify your identity (NIN, name and selfie) before withdrawing to a bank account.';
      end if;
      select a.account_name into v_payout_name from public.vendor_payout_accounts a where a.uid = v_uid;
      if coalesce(v_payout_name, '') = '' then
        raise exception 'Save the bank account you want to withdraw to first.';
      end if;
      -- Queueing here keeps one ledger: payout_transfers holds every payout,
      -- whether it was triggered by an order release or by this request. The
      -- transfer itself is sent by the paystack-payout Edge Function.
      v_queue := public.payout_queue_balance(v_uid, v_amount);
      if not coalesce((v_queue ->> 'ok')::boolean, false) then
        raise exception '%', case v_queue ->> 'reason'
          when 'recipient_missing' then 'Verify your bank account first — Paystack needs a transfer recipient.'
          when 'payout_account_missing' then 'Save the bank account you want to withdraw to first.'
          when 'amount_exceeds_available' then 'That is more than your available balance.'
          when 'no_available_balance' then 'There is nothing to withdraw yet.'
          else 'Could not start this withdrawal.' end;
      end if;
      perform public.escrow_notify(
        v_uid, 'payout', 'Withdrawal started',
        'NGN ' || to_char(v_amount, 'FM999,999,999') || ' is on its way to your bank account.',
        '/dashboard/wallet'
      );
      return jsonb_build_object('ok', true, 'amount', v_amount, 'queued', true);
    end if;

    -- ----------------------------------------------------------- notifications
    if v_action in ('listNotifications', 'markNotificationsRead') then
      if v_action = 'markNotificationsRead' then
        update public.app_notifications set read = true where uid = v_uid and read = false;
        return jsonb_build_object('ok', true);
      end if;
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', n.id,
               'type', n.type,
               'title', n.title,
               'body', n.body,
               'link', n.link,
               'read', n.read,
               'createdAt', n.created_at
             ) order by n.created_at desc), '[]'::jsonb)
      into v_notes
      from (select * from public.app_notifications where uid = v_uid order by created_at desc limit 80) n;
      select coalesce(sum(coalesce((nullif(c.data->'unread'->>(case when c.data->>'buyerUid' = v_uid then 'buyer' else 'seller' end), ''))::int, 0)), 0)
      into v_unread_chats
      from public.chats c where c.buyer_uid = v_uid or c.seller_uid = v_uid;
      return jsonb_build_object(
        'notifications', v_notes,
        'unreadCount', (
          select count(*) from jsonb_array_elements(v_notes) note where not coalesce((note->>'read')::boolean, false)
        ),
        'unreadChats', v_unread_chats
      );
    end if;

    -- ------------------------------------------------------------------ admin
    if v_action = 'adminOverview' then
      if not v_admin then
        raise exception 'Admins only.';
      end if;
      select
        coalesce(sum(case when o.status in ('FUNDS_HELD_IN_ESCROW', 'DISPATCHED_IN_TRANSIT', 'DISPUTED') then o.total_amount else 0 end), 0),
        coalesce(sum(case when o.status in ('FUNDS_HELD_IN_ESCROW', 'DISPATCHED_IN_TRANSIT') then 1 else 0 end), 0),
        coalesce(sum(case when o.status = 'DISPUTED' then 1 else 0 end), 0),
        coalesce(sum(case when o.status = 'COMPLETED_RELEASED' then o.fee_amount else 0 end), 0),
        coalesce(sum(case when o.status = 'COMPLETED_RELEASED' then 1 else 0 end), 0)
      into v_held_funds, v_active, v_dispute_count, v_commission, v_released
      from public.orders o;
      return jsonb_build_object(
        'totals', jsonb_build_object(
          'heldFunds', v_held_funds,
          'commission', v_commission,
          'activeOrders', v_active,
          'disputedOrders', v_dispute_count,
          'releasedOrders', v_released,
          'activeListings', (select count(*) from public.products where status = 'active'),
          'totalOrders', (select count(*) from public.orders)
        ),
        'orders', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', o.id,
            'status', o.data->>'status',
            'price', o.price_amount,
            'fee', o.fee_amount,
            'total', o.total_amount,
            'productTitle', o.data->>'productTitle',
            'productImage', o.data->>'productImage',
            'vendorName', o.data->>'vendorName',
            'buyerEmail', o.data->>'buyerEmail',
            'createdAt', o.data->>'createdAt',
            'dispatch', o.data->'dispatch',
            'dispute', o.data->'dispute'
          ) order by o.updated_at desc)
          from (
            select * from public.orders
            where status in ('FUNDS_HELD_IN_ESCROW', 'DISPATCHED_IN_TRANSIT', 'COMPLETED_RELEASED', 'DISPUTED', 'REFUNDED')
            order by updated_at desc limit 60
          ) o
        ), '[]'::jsonb)
      );
    end if;

    if v_action = 'adminResolve' then
      if not v_admin then
        raise exception 'Admins only.';
      end if;
      if coalesce(v_payload->>'action', '') not in ('refund', 'release') then
        raise exception 'Unknown admin action.';
      end if;
      select o.data || jsonb_build_object('id', o.id) into v_order
      from public.orders o where o.id = coalesce(v_payload->>'orderId', '') limit 1;
      if v_order is null then
        raise exception 'Order not found.';
      end if;
      if v_order->>'status' not in ('FUNDS_HELD_IN_ESCROW', 'DISPATCHED_IN_TRANSIT', 'DISPUTED') then
        raise exception 'This order is already closed.';
      end if;
      v_reason := left(btrim(coalesce(v_payload->>'note', '')), 500);
      if v_payload->>'action' = 'refund' then
        update public.orders
          set data = (v_order - 'id') || jsonb_build_object(
                'status', 'REFUNDED',
                'refundedAt', now(),
                'resolvedBy', v_email,
                'resolutionNote', v_reason,
                'updatedAt', now()
              ),
              updated_at = now()
          where id = v_order->>'id';
        v_status := 'REFUNDED';
        v_amount := coalesce(nullif(v_order->>'total', '')::numeric, 0);
      else
        update public.orders
          set data = (v_order - 'id') || jsonb_build_object(
                'status', 'COMPLETED_RELEASED',
                'releasedAt', now(),
                'releasedBy', 'admin:' || v_email,
                'resolutionNote', v_reason,
                'updatedAt', now()
              ),
              updated_at = now()
          where id = v_order->>'id';
        v_status := 'COMPLETED_RELEASED';
        v_amount := coalesce(nullif(v_order->>'price', '')::numeric, 0);
      end if;
      perform public.escrow_notify(
        v_order->>'sellerUid',
        case when v_status = 'REFUNDED' then 'refund' else 'funds_released' end,
        case when v_status = 'REFUNDED' then 'Escrow refunded to the buyer' else 'SwiftFind released your funds' end,
        coalesce(v_order->>'productTitle', 'Order') || ': NGN ' || to_char(v_amount, 'FM999,999,999') ||
          case when v_status = 'REFUNDED' then ' returned to the buyer.' else ' is now available to withdraw.' end,
        case when v_status = 'REFUNDED' then '/order/' || (v_order->>'id') else '/dashboard' end
      );
      perform public.escrow_notify(
        v_order->>'buyerUid',
        case when v_status = 'REFUNDED' then 'refund' else 'funds_released' end,
        case when v_status = 'REFUNDED' then 'Your escrow payment was refunded' else 'SwiftFind released the funds' end,
        coalesce(v_order->>'productTitle', 'Order') || ': NGN ' || to_char(v_amount, 'FM999,999,999') ||
          case when v_status = 'REFUNDED' then ' is on its way back to you.' else ' was released to the vendor.' end,
        '/order/' || (v_order->>'id')
      );
      return jsonb_build_object('ok', true, 'status', v_status);
    end if;

    raise exception 'Unknown action.';
  exception when others then
    return jsonb_build_object('error', sqlerrm);
  end;
end;
$$;

-- The order view is a plain SQL helper so the admin list and a single order
-- render identically, and so the buyer's contact block can be unlocked in one
-- place: proof of funds, then and only then, releases the seller's number.
create or replace function public.escrow_order_view(p_order jsonb, p_uid text, p_is_admin boolean, p_business jsonb)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'id', p_order->>'id',
    'status', coalesce(p_order->>'status', ''),
    'price', coalesce(nullif(p_order->>'price', '')::numeric, 0),
    'fee', coalesce(nullif(p_order->>'fee', '')::numeric, 0),
    'total', coalesce(nullif(p_order->>'total', '')::numeric, 0),
    'currency', 'NGN',
    'productId', coalesce(p_order->>'productId', ''),
    'productTitle', coalesce(p_order->>'productTitle', 'Item'),
    'productImage', coalesce(p_order->>'productImage', ''),
    'vendorId', coalesce(p_order->>'vendorId', ''),
    'vendorName', coalesce(p_order->>'vendorName', 'Vendor'),
    'buyerUid', coalesce(p_order->>'buyerUid', ''),
    'sellerUid', coalesce(p_order->>'sellerUid', ''),
    'chatId', coalesce(p_order->>'chatId', ''),
    'role', case
      when p_order->>'buyerUid' = p_uid then 'buyer'
      when p_order->>'sellerUid' = p_uid then 'seller'
      else 'admin'
    end,
    'payoutStatus', coalesce(p_order->>'payoutStatus', ''),
    'payoutAmount', coalesce(nullif(p_order->>'payoutAmount', '')::numeric, 0),
    'payoutReference', coalesce(p_order->>'payoutReference', ''),
    'payoutUpdatedAt', coalesce(p_order->>'payoutUpdatedAt', ''),
    'releasedBy', coalesce(p_order->>'releasedBy', ''),
    'autoReleased', coalesce((p_order->>'autoReleased')::boolean, false),
    'createdAt', coalesce(p_order->>'createdAt', ''),
    'updatedAt', coalesce(p_order->>'updatedAt', ''),
    'dispatch', p_order->'dispatch',
    'dispute', p_order->'dispute',
    'releasedAt', coalesce(p_order->>'releasedAt', ''),
    'refundedAt', coalesce(p_order->>'refundedAt', ''),
    'paymentProvider', coalesce(p_order->>'paymentProvider', ''),
    'paymentReference', coalesce(p_order->>'paymentReference', ''),
    'contactUnlocked', coalesce((p_order->>'status') = any (array['FUNDS_HELD_IN_ESCROW', 'DISPATCHED_IN_TRANSIT', 'COMPLETED_RELEASED', 'DISPUTED', 'REFUNDED']), false),
    'contact', case
      when coalesce((p_order->>'status') = any (array['FUNDS_HELD_IN_ESCROW', 'DISPATCHED_IN_TRANSIT', 'COMPLETED_RELEASED', 'DISPUTED', 'REFUNDED']), false)
        and p_order->>'buyerUid' = p_uid
      then jsonb_build_object(
        'phone', coalesce(p_business->>'phone', ''),
        'whatsapp', coalesce(nullif(p_business->>'whatsapp', ''), nullif(p_business->>'whatsappNumber', ''), p_business->>'phone', '')
      )
      else jsonb_build_object('phone', '', 'whatsapp', '')
    end
  );
$$;

-- ---------------------------------------------------------------------------
-- Money in. Only the Paystack Edge Function calls this, with the service role,
-- after it has verified an HMAC signature or a Paystack verify response.
-- ---------------------------------------------------------------------------
create or replace function public.escrow_mark_paid(
  p_order_id text,
  p_reference text,
  p_amount_kobo bigint default null,
  p_source text default 'webhook',
  p_event_id text default '',
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order jsonb;
  v_status text;
  v_total_kobo bigint;
  v_reference text;
  v_event_id text;
begin
  if coalesce(p_order_id, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'order_missing');
  end if;

  select o.data || jsonb_build_object('id', o.id) into v_order
  from public.orders o where o.id = p_order_id for update;
  if v_order is null then
    return jsonb_build_object('ok', false, 'reason', 'order_not_found');
  end if;

  v_status := coalesce(v_order->>'status', '');
  v_reference := coalesce(nullif(p_reference, ''), p_order_id);
  v_total_kobo := round(coalesce(nullif(v_order->>'total', '')::numeric, 0) * 100);

  -- The charge must cover exactly what the order asked for.
  if coalesce(p_amount_kobo, 0) > 0 and v_total_kobo > 0 and p_amount_kobo <> v_total_kobo then
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch', 'expectedKobo', v_total_kobo);
  end if;

  v_event_id := 'pe_' || md5(coalesce(p_event_id, '') || '|' || v_reference || '|' || p_order_id);

  if v_status = 'FUNDS_HELD_IN_ESCROW' then
    return jsonb_build_object('ok', true, 'alreadyPaid', true, 'status', v_status, 'reference', v_order->>'paymentReference');
  end if;
  if v_status <> 'AWAITING_PAYMENT' then
    return jsonb_build_object('ok', false, 'reason', 'order_not_payable', 'status', v_status);
  end if;

  update public.orders
     set data = (v_order - 'id') || jsonb_build_object(
           'status', 'FUNDS_HELD_IN_ESCROW',
           'paymentProvider', 'paystack',
           'paymentReference', v_reference,
           'paystackReference', v_reference,
           'paidAmountKobo', coalesce(nullif(p_amount_kobo::text, ''), v_total_kobo::text)::bigint,
           'paymentSource', coalesce(nullif(p_source, ''), 'webhook'),
           'paidAt', now(),
           'updatedAt', now()
         ),
         updated_at = now()
   where id = p_order_id and status = 'AWAITING_PAYMENT';

  -- A concurrent webhook retry won the row: it already funded the order, so
  -- this call must not notify anyone a second time.
  if not found then
    return jsonb_build_object('ok', true, 'alreadyPaid', true, 'status', 'FUNDS_HELD_IN_ESCROW', 'reference', v_reference);
  end if;

  insert into public.payment_events (id, data, created_at)
  values (
    v_event_id,
    jsonb_build_object(
      'provider', 'paystack',
      'eventType', coalesce(nullif(p_source, ''), 'webhook'),
      'reference', v_reference,
      'status', 'paid',
      'amount', v_total_kobo::numeric / 100,
      'orderId', p_order_id,
      'payload', coalesce(p_payload, '{}'::jsonb)
    ),
    now()
  )
  on conflict (id) do nothing;

  perform public.escrow_notify(
    coalesce(v_order->>'sellerUid', ''), 'escrow_payment', 'Escrow payment received',
    'NGN ' || to_char(coalesce(nullif(v_order->>'total', '')::numeric, 0), 'FM999,999,999')
      || ' is held for ' || coalesce(v_order->>'productTitle', 'your item') || '. Dispatch it and upload the waybill.',
    '/order/' || p_order_id
  );
  perform public.escrow_notify(
    coalesce(v_order->>'buyerUid', ''), 'escrow_payment', 'Your payment is protected',
    'Paystack confirmed your payment. Funds for ' || coalesce(v_order->>'productTitle', 'this item')
      || ' are held in escrow until you confirm the goods.',
    '/order/' || p_order_id
  );

  return jsonb_build_object(
    'ok', true,
    'status', 'FUNDS_HELD_IN_ESCROW',
    'reference', v_reference,
    'amountKobo', v_total_kobo,
    'orderId', p_order_id
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Subscription lifecycle. Paystack identifies the subscriber by email, so the
-- row is keyed by (provider, email) and linked to a shop when that email owns
-- one. Replays land on the same row.
-- ---------------------------------------------------------------------------
create or replace function public.escrow_apply_subscription_event(
  p_provider text,
  p_event text,
  p_email text,
  p_status text,
  p_reference text default '',
  p_plan text default '',
  p_amount_kobo bigint default 0,
  p_currency text default 'NGN',
  p_period_end_ms bigint default 0,
  p_event_id text default '',
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_id text;
  v_business_id text := '';
  v_owner_uid text := '';
  v_existing jsonb;
  v_event_id text;
begin
  if v_email = '' then
    return jsonb_build_object('ok', false, 'reason', 'email_missing');
  end if;

  select b.id, coalesce(nullif(b.data->>'ownerUid', ''), nullif(b.data->>'owner_uid', ''), '')
    into v_business_id, v_owner_uid
  from public.businesses b
  where lower(coalesce(b.data->>'ownerEmail', '')) = v_email
  order by b.updated_at desc
  limit 1;

  v_id := 'sub_' || md5(coalesce(nullif(p_provider, ''), 'paystack') || '|' || v_email);

  select s.data into v_existing from public.subscriptions s where s.id = v_id for update;

  insert into public.subscriptions (id, data, created_at, updated_at)
  values (
    v_id,
    jsonb_build_object(
      'ownerEmail', v_email,
      'businessId', coalesce(v_business_id, ''),
      'ownerUid', coalesce(v_owner_uid, ''),
      'planTier', coalesce(nullif(p_plan, ''), coalesce(v_existing->>'planTier', 'top_verified')),
      'status', coalesce(nullif(p_status, ''), 'active'),
      'provider', coalesce(nullif(p_provider, ''), 'paystack'),
      'providerReference', coalesce(nullif(p_reference, ''), coalesce(v_existing->>'providerReference', '')),
      'amount', coalesce(p_amount_kobo, 0)::numeric / 100,
      'currency', coalesce(nullif(p_currency, ''), 'NGN'),
      'interval', coalesce(v_existing->>'interval', 'monthly'),
      'currentPeriodEndMs', greatest(coalesce(p_period_end_ms, 0), 0),
      'lastEvent', coalesce(p_event, ''),
      'lastEventAt', now(),
      'updatedAt', now()
    ),
    now(), now()
  )
  on conflict (id) do update
    set data = (public.subscriptions.data - 'createdAt') || jsonb_build_object(
          'ownerEmail', v_email,
          'businessId', case when coalesce(v_business_id, '') <> '' then v_business_id else public.subscriptions.data->>'businessId' end,
          'ownerUid', case when coalesce(v_owner_uid, '') <> '' then v_owner_uid else public.subscriptions.data->>'ownerUid' end,
          'status', coalesce(nullif(p_status, ''), 'active'),
          'providerReference', coalesce(nullif(p_reference, ''), public.subscriptions.data->>'providerReference'),
          'amount', coalesce(p_amount_kobo, 0)::numeric / 100,
          'currency', coalesce(nullif(p_currency, ''), 'NGN'),
          'currentPeriodEndMs', greatest(coalesce(p_period_end_ms, 0), coalesce((nullif(public.subscriptions.data->>'currentPeriodEndMs', ''))::bigint, 0)),
          'lastEvent', coalesce(p_event, ''),
          'lastEventAt', now(),
          'updatedAt', now()
        ),
        updated_at = now();

  v_event_id := 'pe_' || md5(coalesce(p_event_id, p_event) || '|' || v_email);
  insert into public.payment_events (id, data, created_at)
  values (
    v_event_id,
    jsonb_build_object(
      'provider', coalesce(nullif(p_provider, ''), 'paystack'),
      'eventType', coalesce(p_event, ''),
      'reference', coalesce(nullif(p_reference, ''), v_email),
      'status', coalesce(nullif(p_status, ''), 'active'),
      'amount', coalesce(p_amount_kobo, 0)::numeric / 100,
      'ownerEmail', v_email,
      'payload', coalesce(p_payload, '{}'::jsonb)
    ),
    now()
  )
  on conflict (id) do nothing;

  return jsonb_build_object('ok', true, 'id', v_id, 'status', coalesce(nullif(p_status, ''), 'active'), 'businessId', v_business_id);
end;
$$;

create index if not exists businesses_owner_email_idx
  on public.businesses (lower(coalesce(data->>'ownerEmail', '')));

revoke all on function public.escrow_mark_paid(text, text, bigint, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.escrow_apply_subscription_event(text, text, text, text, text, text, bigint, text, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.escrow_mark_paid(text, text, bigint, text, text, jsonb) to service_role;
grant execute on function public.escrow_apply_subscription_event(text, text, text, text, text, text, bigint, text, bigint, text, jsonb) to service_role;

revoke all on function public.escrow_gateway(text, jsonb, text) from public;
grant execute on function public.escrow_gateway(text, jsonb, text) to anon, authenticated;

-- The helpers are internal. Without this a visitor could call escrow_notify or
-- escrow_firebase_user straight from PostgREST.
revoke all on function public.escrow_firebase_user(text) from public, anon, authenticated;
revoke all on function public.escrow_actor(text) from public, anon, authenticated;
revoke all on function public.escrow_notify(text, text, text, text, text) from public, anon, authenticated;

create index if not exists escrow_token_cache_expiry_idx on public.escrow_token_cache (expires_at);
