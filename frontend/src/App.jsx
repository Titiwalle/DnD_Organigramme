import { useState, useEffect } from 'react';
import { api } from './api.js';
import CharacterCard from './components/CharacterCard.jsx';
import CharacterForm from './components/CharacterForm.jsx';
import CharacterDetail from './components/CharacterDetail.jsx';
import LoginPage from './components/LoginPage.jsx';
import AccountManager from './components/AccountManager.jsx';
import AdminTools from './components/AdminTools.jsx';
import ThetasTools from './components/ThetasTools.jsx';
import LinksView from './components/LinksView.jsx';
import Mascot from './components/Mascot.jsx';
import ConfirmModal from './components/ConfirmModal.jsx';
import GameView from './components/GameView.jsx';
import EnemiesView from './components/EnemiesView.jsx';
import DuelView from './components/DuelView.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [showAccountManager, setShowAccountManager] = useState(false);
  const [view, setView] = useState('registre');
  const [characters, setCharacters] = useState([]);
  const [statuts, setStatuts] = useState([]);
  const [affectations, setAffectations] = useState([]);
  const [roles, setRoles] = useState([]);
  const [relationTypes, setRelationTypes] = useState([]);
  const [mascotConfig, setMascotConfig] = useState({});
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ search: '', role: 'all', affectation: 'all' });
  const [sortBy, setSortBy] = useState('updated');
  const [showNewModal, setShowNewModal] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    api
      .me()
      .then((u) => {
        setUser(u);
        if (u) return loadAppData();
      })
      .catch(() => setUser(null))
      .finally(() => setAuthLoading(false));
  }, []);

  function loadAppData() {
    setLoading(true);
    return Promise.all([
      api.getCharacters().then(setCharacters).catch(() => showToast('Impossible de charger le registre.')),
      api.getStatuts().then(setStatuts).catch(() => {}),
      api.getAffectations().then(setAffectations).catch(() => {}),
      api.getRoles().then(setRoles).catch(() => {}),
      api.getRelationTypes().then(setRelationTypes).catch(() => {}),
      api.getMascotConfig().then(setMascotConfig).catch(() => {})
    ]).finally(() => setLoading(false));
  }

  function rememberStatutLocally(value) {
    const v = (value || '').trim();
    if (!v) return;
    setStatuts((prev) => (prev.some((s) => s.toLowerCase() === v.toLowerCase()) ? prev : [...prev, v].sort((a, b) => a.localeCompare(b))));
  }

  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key !== 'Escape') return;
      if (confirm) { setConfirm(null); return; }
      if (showNewModal) { setShowNewModal(false); return; }
      if (showAccountManager) { setShowAccountManager(false); return; }
      if (detailId) { setDetailId(null); return; }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirm, showNewModal, showAccountManager, detailId]);

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }

  async function handleLogin(username, password) {
    const u = await api.login(username, password);
    setUser(u);
    await loadAppData();
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch (e) {
      // on déconnecte quand même côté client
    }
    setUser(null);
    setCharacters([]);
    setStatuts([]);
    setAffectations([]);
    setRoles([]);
    setRelationTypes([]);
    setMascotConfig({});
    setShowAccountManager(false);
  }

  async function handleCreate(data) {
    try {
      const created = await api.createCharacter(data);
      setCharacters((prev) => [created, ...prev]);
      rememberStatutLocally(created.affectationPlus);
      setShowNewModal(false);
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handleUpdateGeneral(id, data) {
    try {
      const updated = await api.updateCharacter(id, data);
      setCharacters((prev) => prev.map((c) => (c.id === id ? updated : c)));
      rememberStatutLocally(updated.affectationPlus);
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handleUpdateSheet(id, sheet) {
    try {
      const updated = await api.updateSheet(id, sheet);
      setCharacters((prev) => prev.map((c) => (c.id === id ? updated : c)));
      return true;
    } catch (e) {
      showToast(e.message);
      return false;
    }
  }

  async function handleDeleteCharacter(id) {
    try {
      await api.deleteCharacter(id);
      setCharacters((prev) => prev.filter((c) => c.id !== id));
      setDetailId(null);
      setConfirm(null);
      showToast('Fiche supprimée du registre.');
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handleSaveTestimony(id, text) {
    try {
      const updated = await api.saveTestimony(id, text);
      setCharacters((prev) => prev.map((c) => (c.id === id ? updated : c)));
    } catch (e) {
      showToast(e.message);
    }
  }

  async function handleDeleteTestimony(id) {
    try {
      const updated = await api.deleteTestimony(id);
      setCharacters((prev) => prev.map((c) => (c.id === id ? updated : c)));
      setConfirm(null);
    } catch (e) {
      showToast(e.message);
    }
  }

  const filtered = characters.filter((c) => {
    if (filters.role !== 'all' && c.role !== filters.role) return false;
    if (filters.affectation !== 'all' && c.affectationType !== filters.affectation) return false;
    if (filters.search && !c.name.toLowerCase().includes(filters.search.toLowerCase())) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === 'name') return a.name.localeCompare(b.name);
    if (sortBy === 'testimonies') return (b.temoignages?.length || 0) - (a.temoignages?.length || 0);
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });

  const detailChar = characters.find((c) => c.id === detailId);

  let content;

  if (authLoading) {
    content = <div className="loading-screen">Ouverture du registre…</div>;
  } else if (!user) {
    content = <LoginPage onLogin={handleLogin} />;
  } else if (loading) {
    content = <div className="loading-screen">Ouverture du registre…</div>;
  } else {
    content = (
    <div id="app">
      <div className="topbar">
        <div>
          <p className="brand-eyebrow">Registre commun</p>
          <h1 className="brand-title">Le Registre des Compagnons</h1>
          <p className="brand-sub">Chaque nom, une histoire commune.</p>
        </div>
        <div className="whoami">
          Connectée en tant que{' '}
          <b style={user.characterId && user.color ? { color: user.color } : undefined}>{user.username}</b>
          {user.characterId && (
            <input
              type="color"
              className="color-swatch-input whoami-color"
              value={user.color || '#e6c458'}
              onChange={(e) => setUser((u) => ({ ...u, color: e.target.value }))}
              onBlur={(e) => api.setMyColor(e.target.value).catch((err) => showToast(err.message))}
              title="Ta couleur (ton nom et tes dessins dans l'onglet Jeu)"
              aria-label="Choisir ta couleur"
            />
          )}
          {user.role === 'admin' ? ' · admin' : user.role === 'lecteur' ? ' · lecture seule' : ''}
          {user.username.toLowerCase() === 'admin' && <button onClick={() => setShowAccountManager(true)}>gérer les comptes</button>}
          <button onClick={handleLogout}>se déconnecter</button>
        </div>
      </div>

      <div className="tabs">
        <button className={`tab ${view === 'registre' ? 'active' : ''}`} onClick={() => setView('registre')}>
          Registre
        </button>
        <button className={`tab ${view === 'liens' ? 'active' : ''}`} onClick={() => setView('liens')}>
          Liens
        </button>
        <button className={`tab ${view === 'jeu' ? 'active' : ''}`} onClick={() => setView('jeu')}>
          Jeu
        </button>
        <button className={`tab ${view === 'test' ? 'active' : ''}`} onClick={() => setView('test')}>
          Test
        </button>
        {user.mj && (
          <button className={`tab ${view === 'ennemis' ? 'active' : ''}`} onClick={() => setView('ennemis')}>
            Ennemis
          </button>
        )}
        {user.role === 'admin' && (
          <button className={`tab ${view === 'admin' ? 'active' : ''}`} onClick={() => setView('admin')}>
            Admin
          </button>
        )}
        {user.username.toLowerCase() === 'thêtas skoupa' && (
          <button className={`tab ${view === 'thetas' ? 'active' : ''}`} onClick={() => setView('thetas')}>
            Thêtas
          </button>
        )}
      </div>

      {view === 'registre' && (
        <>
          <div className="toolbar">
        <input
          type="text"
          placeholder="Rechercher un nom…"
          value={filters.search}
          onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
        />
        <select value={filters.role} onChange={(e) => setFilters((f) => ({ ...f, role: e.target.value }))}>
          <option value="all">Tous les rôles</option>
          {roles.map((r) => (
            <option key={r.name} value={r.name}>
              {r.name}
            </option>
          ))}
        </select>
        <select value={filters.affectation} onChange={(e) => setFilters((f) => ({ ...f, affectation: e.target.value }))}>
          <option value="all">Toutes affectations</option>
          {affectations.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name}
            </option>
          ))}
        </select>
        <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
          <option value="updated">Dernière modification</option>
          <option value="name">Nom (A-Z)</option>
          <option value="testimonies">Nombre de témoignages</option>
        </select>
        <span className="spacer"></span>
        {user.role !== 'lecteur' && (
          <button className="btn btn-primary" onClick={() => setShowNewModal(true)}>
            + Nouveau compagnon
          </button>
        )}
      </div>

      {filtered.length > 0 ? (
        <div className="grid">
          {sorted.map((c) => (
            <CharacterCard key={c.id} character={c} roles={roles} onOpen={setDetailId} />
          ))}
        </div>
      ) : characters.length === 0 ? (
        <div className="empty-state">
          <h3>Le registre est vierge</h3>
          {user.role === 'lecteur' ? (
            <p>Aucun compagnon pour l'instant.</p>
          ) : (
            <>
              <p>Inscris le premier compagnon pour commencer la chronique.</p>
              <button className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => setShowNewModal(true)}>
                + Nouveau compagnon
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="empty-state">
          <p>Aucun compagnon ne correspond à ces filtres.</p>
        </div>
      )}
        </>
      )}

      {view === 'liens' && (
        <LinksView
          characters={characters}
          relationTypes={relationTypes}
          affectations={affectations}
          roles={roles}
          readOnly={user.role === 'lecteur'}
          showToast={showToast}
        />
      )}

      {view === 'jeu' && <GameView user={user} characters={characters} showToast={showToast} />}
      {view === 'ennemis' && user.mj && <EnemiesView showToast={showToast} />}
      {view === 'test' && <DuelView user={user} characters={characters} showToast={showToast} />}

      {view === 'admin' && user.role === 'admin' && (
        <AdminTools
          statuts={statuts}
          affectations={affectations}
          roles={roles}
          relationTypes={relationTypes}
          onStatutsChange={setStatuts}
          onAffectationsChange={setAffectations}
          onRolesChange={setRoles}
          onRelationTypesChange={setRelationTypes}
          showToast={showToast}
        />
      )}

      {view === 'thetas' && user.username.toLowerCase() === 'thêtas skoupa' && (
        <ThetasTools config={mascotConfig} onConfigChange={setMascotConfig} showToast={showToast} />
      )}

      {showNewModal && (
        <div className="overlay">
          <div className="modal">
            <h2>Inscrire un compagnon</h2>
            <p className="modal-sub">Ajoute une nouvelle fiche au registre commun.</p>
            <CharacterForm
              submitLabel="Ajouter au registre"
              statutSuggestions={statuts}
              affectationSuggestions={affectations.map((a) => a.name)}
              roleSuggestions={roles.map((r) => r.name)}
              onSubmit={handleCreate}
              onCancel={() => setShowNewModal(false)}
            />
          </div>
        </div>
      )}

      {showAccountManager && (
        <AccountManager
          currentUsername={user.username}
          onClose={() => setShowAccountManager(false)}
          onToast={showToast}
          characters={characters}
          onSelfMjChange={(mj) => setUser((u) => ({ ...u, mj }))}
          onSelfCharacterChange={(characterId) => setUser((u) => ({ ...u, characterId }))}
        />
      )}

      {confirm && <ConfirmModal message={confirm.message} onConfirm={confirm.onConfirm} onCancel={() => setConfirm(null)} />}

      {detailChar && (
        <CharacterDetail
          key={detailChar.id}
          character={detailChar}
          characters={characters}
          relationTypes={relationTypes}
          onCharacterChange={(updated) => setCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))}
          onOpenCharacter={setDetailId}
          showToast={showToast}
          pseudo={user.username}
          statutSuggestions={statuts}
          affectationSuggestions={affectations.map((a) => a.name)}
          roleSuggestions={roles.map((r) => r.name)}
          roles={roles}
          readOnly={user.role === 'lecteur'}
          onClose={() => setDetailId(null)}
          onUpdate={handleUpdateGeneral}
          onUpdateSheet={handleUpdateSheet}
          onDelete={(id) =>
            setConfirm({
              message: `Supprimer définitivement la fiche de ${detailChar.name} ?`,
              onConfirm: () => handleDeleteCharacter(id)
            })
          }
          onSaveTestimony={handleSaveTestimony}
          onDeleteTestimony={(id) =>
            setConfirm({
              message: 'Supprimer ton témoignage sur ce personnage ?',
              onConfirm: () => handleDeleteTestimony(id)
            })
          }
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
    );
  }

  return (
    <>
      {content}
      {mascotConfig.enabled !== false && <Mascot config={mascotConfig} />}
    </>
  );
}
