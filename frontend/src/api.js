const BASE = '/api';

async function request(path, options = {}) {
  const res = await fetch(BASE + path, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...options
  });

  if (!res.ok) {
    let message = 'Erreur réseau.';
    try {
      const data = await res.json();
      message = data.error || message;
    } catch (e) {
      // pas de corps JSON, on garde le message par défaut
    }
    throw new Error(message);
  }

  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  // ---- Ennemis (Maître MJ) ----
  getEnemies: () => request('/game/enemies'),
  createEnemy: (data) => request('/game/enemies', { method: 'POST', body: JSON.stringify(data) }),
  updateEnemy: (id, data) => request(`/game/enemies/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  updateEnemySheet: (id, sheet) => request(`/game/enemies/${id}/sheet`, { method: 'PUT', body: JSON.stringify(sheet) }),
  deleteEnemy: (id) => request(`/game/enemies/${id}`, { method: 'DELETE' }),

  // ---- Onglet Test : duels 1 contre 1 ----
  getDuels: () => request('/duels'),
  createDuel: (a, b) => request('/duels', { method: 'POST', body: JSON.stringify({ a, b }) }),
  getDuel: (id, v) => request(`/duels/${id}${v ? `?v=${encodeURIComponent(v)}` : ''}`),
  duelAction: (id, body) => request(`/duels/${id}/action`, { method: 'POST', body: JSON.stringify(body) }),
  deleteDuel: (id) => request(`/duels/${id}`, { method: 'DELETE' }),

  // ---- Onglet Jeu ----
  getScenes: () => request('/game/scenes'),
  createScene: (name) => request('/game/scenes', { method: 'POST', body: JSON.stringify({ name }) }),
  getScene: (id) => request(`/game/scenes/${id}`),
  updateScene: (id, changes) => request(`/game/scenes/${id}`, { method: 'PUT', body: JSON.stringify(changes) }),
  deleteScene: (id) => request(`/game/scenes/${id}`, { method: 'DELETE' }),
  uploadSceneImage: (id, dataUrl) =>
    request(`/game/scenes/${id}/images`, { method: 'POST', body: JSON.stringify({ dataUrl }) }),
  setActiveScene: (sceneId) => request('/game/active', { method: 'PUT', body: JSON.stringify({ sceneId }) }),
  setTokenHp: (sceneId, tokenId, hp) =>
    request(`/game/scenes/${sceneId}/hp/${tokenId}`, { method: 'PUT', body: JSON.stringify({ hp }) }),
  getSceneLive: (id, version) => request(`/game/scenes/${id}/live${version ? `?v=${encodeURIComponent(version)}` : ''}`),
  addStroke: (points, width) => request('/game/active/strokes', { method: 'POST', body: JSON.stringify({ points, width }) }),
  clearMyStrokes: () => request('/game/active/strokes', { method: 'DELETE' }),
  clearAllStrokes: (sceneId) => request(`/game/scenes/${sceneId}/strokes`, { method: 'DELETE' }),
  restoreScene: (id) => request(`/game/scenes/${id}/restore`, { method: 'POST' }),
  purgeScene: (id) => request(`/game/scenes/${id}?definitif=1`, { method: 'DELETE' }),
  setMyColor: (color) => request('/me/color', { method: 'PUT', body: JSON.stringify({ color }) }),
  getActiveScene: (version) => request(`/game/active${version ? `?v=${encodeURIComponent(version)}` : ''}`),

  login: (username, password) =>
    request('/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => request('/logout', { method: 'POST' }),
  me: () => request('/me'),

  getUsers: () => request('/users'),
  createUser: (data) => request('/users', { method: 'POST', body: JSON.stringify(data) }),
  updateUser: (username, data) =>
    request(`/users/${encodeURIComponent(username)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteUser: (username) =>
    request(`/users/${encodeURIComponent(username)}`, { method: 'DELETE' }),

  getCharacters: () => request('/characters'),
  getStatuts: () => request('/statuts'),
  createStatut: (value) => request('/statuts', { method: 'POST', body: JSON.stringify({ value }) }),
  deleteStatut: (value) => request(`/statuts/${encodeURIComponent(value)}`, { method: 'DELETE' }),

  getAffectations: () => request('/affectations'),
  createAffectation: (value, color) => request('/affectations', { method: 'POST', body: JSON.stringify({ value, color }) }),
  updateAffectation: (value, data) =>
    request(`/affectations/${encodeURIComponent(value)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteAffectation: (value) => request(`/affectations/${encodeURIComponent(value)}`, { method: 'DELETE' }),

  getRoles: () => request('/roles'),
  createRole: (value, color) => request('/roles', { method: 'POST', body: JSON.stringify({ value, color }) }),
  updateRole: (value, data) =>
    request(`/roles/${encodeURIComponent(value)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteRole: (value) => request(`/roles/${encodeURIComponent(value)}`, { method: 'DELETE' }),

  getRelationTypes: () => request('/relation-types'),
  createRelationType: (value, color) => request('/relation-types', { method: 'POST', body: JSON.stringify({ value, color }) }),
  updateRelationType: (value, data) =>
    request(`/relation-types/${encodeURIComponent(value)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteRelationType: (value) => request(`/relation-types/${encodeURIComponent(value)}`, { method: 'DELETE' }),

  getCanvasLayout: () => request('/canvas-layout'),
  saveCanvasLayout: (data) => request('/canvas-layout', { method: 'PUT', body: JSON.stringify(data) }),
  resetCanvasLayout: () => request('/canvas-layout', { method: 'DELETE' }),

  getMascotConfig: () => request('/mascot-config'),
  setMascotState: (state, type, value, color, size, duration) =>
    request('/mascot-config', { method: 'PUT', body: JSON.stringify({ state, type, value, color, size, duration }) }),
  resetMascotState: (state) => request(`/mascot-config/${state}`, { method: 'DELETE' }),
  setMascotEnabled: (enabled) =>
    request('/mascot-config/enabled', { method: 'PUT', body: JSON.stringify({ enabled }) }),

  createCharacter: (data) =>
    request('/characters', { method: 'POST', body: JSON.stringify(data) }),
  updateCharacter: (id, data) =>
    request(`/characters/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  updateResources: (id, resources) => request(`/characters/${id}/resources`, { method: 'PUT', body: JSON.stringify(resources) }),
  updateSpells: (id, spells) => request(`/characters/${id}/spells`, { method: 'PUT', body: JSON.stringify({ spells }) }),
  updateSheet: (id, sheet) =>
    request(`/characters/${id}/sheet`, { method: 'PUT', body: JSON.stringify(sheet) }),
  deleteCharacter: (id) =>
    request(`/characters/${id}`, { method: 'DELETE' }),
  saveTestimony: (id, text) =>
    request(`/characters/${id}/testimony`, {
      method: 'PUT',
      body: JSON.stringify({ text })
    }),
  deleteTestimony: (id) =>
    request(`/characters/${id}/testimony`, { method: 'DELETE' }),

  getRelations: () => request('/relations'),
  updateEquipment: (id, items) => request(`/characters/${id}/equipment`, { method: 'PUT', body: JSON.stringify({ items }) }),
  updateAvatar: (id, avatar) => request(`/characters/${id}/avatar`, { method: 'PUT', body: JSON.stringify({ avatar }) }),
  getMedia: (id) => request(`/characters/${id}/media`),
  addMedia: (id, dataUrl) => request(`/characters/${id}/media`, { method: 'POST', body: JSON.stringify({ dataUrl }) }),
  deleteMedia: (id, mediaId) => request(`/characters/${id}/media/${mediaId}`, { method: 'DELETE' }),
  mediaUrl: (mediaId) => `${BASE}/media/${mediaId}`,
  createRelation: (data) => request('/relations', { method: 'POST', body: JSON.stringify(data) }),
  deleteRelation: (id) => request(`/relations/${id}`, { method: 'DELETE' })
};
