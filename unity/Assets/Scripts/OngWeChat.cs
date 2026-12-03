using System;
using System.Runtime.InteropServices;
using UnityEngine;

public sealed class OngWeChat : MonoBehaviour
{
    [SerializeField] string apiOrigin = "";
    public string SessionToken { get; private set; }
    public string Status { get; private set; }

    [Serializable]
    sealed class LoginResponse { public string token; }

#if UNITY_WEBGL && !UNITY_EDITOR
    [DllImport("__Internal")]
    static extern void OngWechatLogin(string apiOrigin, string receiver);
#endif

    public void Login()
    {
        if (!Uri.TryCreate(apiOrigin, UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
            uri.HostNameType != UriHostNameType.Dns || uri.GetLeftPart(UriPartial.Authority) != apiOrigin)
        {
            Status = "请配置已加入微信白名单的 HTTPS API 域名。";
            return;
        }

#if UNITY_WEBGL && !UNITY_EDITOR
        OngWechatLogin(apiOrigin, gameObject.name);
#else
        Status = "请在微信开发者工具中运行小游戏构建。";
#endif
    }

    public void OnWechatResponse(string json)
    {
        SessionToken = JsonUtility.FromJson<LoginResponse>(json)?.token;
        Status = string.IsNullOrEmpty(SessionToken) ? "微信登录未完成。" : "微信登录成功。";
    }

    public void OnWechatError(string message) => Status = message;
}
