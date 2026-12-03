const identityEncoder = new TextEncoder();
const identityHex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const identityDigest = async text => identityHex(await crypto.subtle.digest('SHA-256', identityEncoder.encode(text)));
export async function identityHmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', identityEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign']);
  return identityHex(await crypto.subtle.sign('HMAC', key, identityEncoder.encode(text)));
}

const identityEncode = text => encodeURIComponent(text).replace(/[!'()*]/g, c =>
  '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function createIdentityProviders(env, fetcher = fetch) {
  const sms = [env.ONG_SMS_KEY_ID, env.ONG_SMS_KEY_SECRET, env.ONG_SMS_SIGN, env.ONG_SMS_TEMPLATE].every(Boolean) &&
    typeof env.ONG_SMS_OTP_KEY === 'string' && env.ONG_SMS_OTP_KEY.length >= 32;
  const wechat = Boolean(env.ONG_WECHAT_APP_ID && env.ONG_WECHAT_SECRET);
  return {
    otpKey: sms ? env.ONG_SMS_OTP_KEY : '',
    appId: wechat ? env.ONG_WECHAT_APP_ID : '',
    sendSms: sms ? async (phone, code) => {
      const host = 'dysmsapi.aliyuncs.com';
      const query = Object.entries({ PhoneNumbers: phone.slice(3), SignName: env.ONG_SMS_SIGN,
        TemplateCode: env.ONG_SMS_TEMPLATE, TemplateParam: JSON.stringify({ code }) })
        .sort(([a], [b]) => a < b ? -1 : 1).map(([name, value]) => identityEncode(name) + '=' + identityEncode(value)).join('&');
      const headers = {
        host, 'x-acs-action': 'SendSms', 'x-acs-content-sha256': await identityDigest(''),
        'x-acs-date': new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        'x-acs-signature-nonce': crypto.randomUUID(), 'x-acs-version': '2017-05-25'
      };
      if (env.ONG_SMS_SECURITY_TOKEN) headers['x-acs-security-token'] = env.ONG_SMS_SECURITY_TOKEN;
      const names = Object.keys(headers).sort();
      const signed = names.join(';');
      const canonical = ['POST', '/', query, names.map(name => name + ':' + headers[name] + '\n').join(''),
        signed, headers['x-acs-content-sha256']].join('\n');
      const signature = await identityHmac(env.ONG_SMS_KEY_SECRET, 'ACS3-HMAC-SHA256\n' + await identityDigest(canonical));
      headers.Authorization = 'ACS3-HMAC-SHA256 Credential=' + env.ONG_SMS_KEY_ID + ',SignedHeaders=' + signed + ',Signature=' + signature;
      const result = await fetcher('https://' + host + '/?' + query, {
        method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(8000)
      });
      if (!result.ok || (await result.json()).Code !== 'OK') throw new Error('SMS delivery was rejected');
    } : null,
    exchangeWechat: wechat ? async code => {
      const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
      url.search = new URLSearchParams({ appid: env.ONG_WECHAT_APP_ID, secret: env.ONG_WECHAT_SECRET,
        js_code: code, grant_type: 'authorization_code' }).toString();
      const result = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      const data = result.ok ? await result.json() : {};
      return typeof data.openid === 'string' && data.openid.length <= 128 ? data.openid : null;
    } : null
  };
}
