"use client";

import { useCallback, useRef } from "react";

// Appels /api avec le jeton de connexion. Référence stable : on peut la mettre dans les dépendances d'un effet.
export default function useApi(getAuthHeaders, onUnauthorized) {
  const latest = useRef({ getAuthHeaders, onUnauthorized });
  latest.current = { getAuthHeaders, onUnauthorized };

  return useCallback(async (path, { method = "GET", json, form } = {}) => {
    const headers = { ...(await latest.current.getAuthHeaders()) };
    if (json) headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch(path, { method, headers, body: form || (json ? JSON.stringify(json) : undefined) });
    } catch {
      return { ok: false, status: 0, data: { error: "Connexion impossible. Vérifie ta connexion internet." } };
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) latest.current.onUnauthorized?.();
    return { ok: res.ok, status: res.status, data };
  }, []);
}
