mergeInto(LibraryManager.library, {
  OngWechatLogin: function (originPointer, receiverPointer) {
    var origin = UTF8ToString(originPointer);
    var receiver = UTF8ToString(receiverPointer);
    function fail() {
      SendMessage(receiver, "OnWechatError", "微信登录未完成，请稍后重试。");
    }
    if (typeof wx === "undefined" || typeof wx.login !== "function") {
      fail();
      return;
    }
    wx.login({
      success: function (login) {
        if (!login.code) { fail(); return; }
        wx.request({
          url: origin + "/api/auth/wechat",
          method: "POST",
          header: { "content-type": "application/json" },
          data: { code: login.code },
          success: function (res) {
            if (res.statusCode !== 200 || !res.data || !res.data.token) { fail(); return; }
            SendMessage(receiver, "OnWechatResponse", JSON.stringify(res.data));
          },
          fail: fail
        });
      },
      fail: fail
    });
  }
});
