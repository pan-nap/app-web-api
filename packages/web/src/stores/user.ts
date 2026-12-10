import { defineStore } from "pinia";
import { Utils } from "hs-admin-ui";
import { useDictionaryStore } from "@/stores/dictionary";

export const useUserStore = defineStore("user", () => {
  const isLoggedIn = async () => {
    const userInfo = await Utils.systemStore.get("userInfo");
    return !!userInfo?.access_token;
  };

  const login = async (username: string, password: string) => {
    return Utils.useRequest("/sf-web/login", { username, password }, "post").then(async (res) => {
      await Utils.systemStore.set("userInfo", res.data);
      // 字典加载失败不应把已成功的登录判为失败，这里只记录告警
      void useDictionaryStore()
        .fetchDictionaries()
        .catch((error) => console.warn("[user] 字典加载失败", error));
      return res.data;
    });
  };

  const logout = () => {
    return Utils.useRequest("/sf-web/logout", { title: "退出登录" }, "post").then(() => Utils.systemStore.remove("userInfo"));
  };

  return { isLoggedIn, login, logout };
});
