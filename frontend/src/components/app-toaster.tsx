"use client";

import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";

export function AppToaster() {
  return (
    <ToastContainer
      position="top-right"
      autoClose={3600}
      newestOnTop
      closeOnClick
      pauseOnHover
      draggable
      icon={false}
      toastClassName="rm-toast"
      bodyClassName="rm-toast-body"
      progressClassName="rm-toast-progress"
    />
  );
}
