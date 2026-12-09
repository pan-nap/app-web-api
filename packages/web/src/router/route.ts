import type { RouteRecordRaw } from "vue-router";

const routes: RouteRecordRaw[] = [
  {
    path: "/",
    redirect: "/admin/student"
  },
  {
    path: "/login",
    name: "login",
    component: () => import("@/views/login/index.vue"),
    meta: { title: "登录", requiresAuth: false }
  },
  {
    // 移动端 3D 阅片页：由 App 的 web-view 承载，token 通过 URL fragment 注入，
    // 因此不能套用后台登录守卫（否则 WebView 内无登录态会被弹回登录页）。
    path: "/pacs-3d",
    name: "pacs3d",
    component: () => import("@/views/pacs/mobile3d/index.vue"),
    meta: { title: "移动三维阅片", requiresAuth: false }
  },
  {
    // 移动端三维模型页：加载后端预生成的 GLB，只需渲染与手势，算力与流量开销远低于体渲染。
    path: "/pacs-3d/glb",
    name: "pacs3dGlb",
    component: () => import("@/views/pacs/mobile3d/glb.vue"),
    meta: { title: "移动三维模型", requiresAuth: false }
  },
  {
    path: "/admin",
    name: "admin",
    component: () => import("@/views/layout/index.vue"),
    meta: { title: "后台管理", requiresAuth: true },
    children: [
      {
        path: "student",
        name: "student",
        component: () => import("@/views/admin/student/index.vue"),
        meta: { title: "学生管理" }
      },
      {
        path: "order",
        name: "order",
        component: () => import("@/views/admin/order/index.vue"),
        meta: { title: "订单管理" }
      },
      {
        path: "employee",
        name: "employee",
        component: () => import("@/views/admin/employee/index.vue"),
        meta: { title: "员工管理" }
      },
      {
        path: "upload",
        name: "upload",
        component: () => import("@/views/admin/upload/index.vue"),
        meta: { title: "上传文件" }
      },
      {
        path: "dictionary",
        name: "dictionary",
        component: () => import("@/views/admin/dictionary/index.vue"),
        meta: { title: "字典管理" }
      },
      {
        path: "documents",
        name: "documents",
        component: () => import("@/views/admin/documents/index.vue"),
        meta: { title: "文书管理" }
      },
      {
        path: "temperature",
        name: "temperature",
        component: () => import("@/views/admin/temperature/index.vue"),
        meta: { title: "体温单" }
      },
      {
        path: "pacs",
        name: "pacs",
        component: () => import("@/views/admin/pacs/index.vue"),
        meta: { title: "PACS阅片" }
      }
    ]
  }
];

export default routes;
