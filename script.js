// As contas e a sessão são locais; cada usuário tem seus próprios dados do painel.
const STORAGE_KEY = 'ilhasnet-field-management-v1';
const ACCOUNTS_STORAGE_KEY = 'ilhasnet-local-users-v1';
const SESSION_STORAGE_KEY = 'ilhasnet-local-session-v1';
const PASSWORD_ITERATIONS = 120000;
const STATUS_CLASS = {
    'Concluído': 'status-concluido',
    'Em andamento': 'status-andamento',
    'Pendente': 'status-pendente'
};
const TEAM_LABELS = {
    internal: 'Equipe interna',
    outsourced: 'Equipe terceirizada'
};
const VIEW_INFO = {
    dashboard: ['Visão geral', 'Acompanhe a produtividade e as atividades da equipe.'],
    services: ['Serviços', 'Consulte e gerencie os atendimentos da operação.'],
    technicians: ['Técnicos', 'Organize os profissionais da sua equipe de campo.'],
    materials: ['Materiais', 'Acompanhe o consumo registrado nos atendimentos.']
};

const toast = document.querySelector('#toast');
const serviceDialog = document.querySelector('#service-dialog');
const authScreen = document.querySelector('#auth-screen');
const appShell = document.querySelector('#app-shell');
const authMessage = document.querySelector('#auth-message');
// state mantém os dados em memória enquanto a página está aberta.
let state = { technicians: [], services: [] };
let activeUser = null;
let editingServiceId = null;
let editingTechnicianId = null;
let toastTimer;

function showAuthMessage(message, success) {
    authMessage.textContent = message;
    authMessage.classList.toggle('success', Boolean(success));
    authMessage.hidden = false;
}

// Mostra mensagens para confirmar ações ou avisar sobre erros; depois as oculta.
function showToast(message, success) {
    toast.textContent = message;
    toast.classList.toggle('success', Boolean(success));
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toast.hidden = true; }, 5000);
}

// Escapa caracteres especiais antes de inserir texto do usuário em HTML.
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

// Lê os usuários cadastrados e informa se o armazenamento local estiver inválido.
function readUsers() {
    try {
        const saved = localStorage.getItem(ACCOUNTS_STORAGE_KEY);
        if (!saved) return [];
        const users = JSON.parse(saved);
        if (!Array.isArray(users) || users.some(user => (
            !user || typeof user.id !== 'string' || typeof user.email !== 'string'
            || typeof user.salt !== 'string' || typeof user.passwordHash !== 'string'
        ))) {
            throw new Error('Formato de contas inválido.');
        }
        return users;
    } catch (error) {
        showAuthMessage('Não foi possível ler as contas salvas neste navegador.');
        console.error('Falha ao carregar as contas locais:', error);
        return null;
    }
}

function saveUsers(users) {
    try {
        localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(users));
        return true;
    } catch (error) {
        showAuthMessage('Não foi possível salvar a conta neste navegador. Verifique as permissões e o espaço disponível.');
        console.error('Falha ao salvar as contas locais:', error);
        return false;
    }
}

function bytesToBase64(bytes) {
    return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
}

function base64ToBytes(value) {
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

// Deriva um hash com salt e PBKDF2; a senha original não é armazenada.
async function hashPassword(password, salt) {
    if (!window.crypto || !window.crypto.subtle) {
        throw new Error('A API Web Crypto não está disponível.');
    }
    const key = await window.crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(password),
        'PBKDF2',
        false,
        ['deriveBits']
    );
    const hash = await window.crypto.subtle.deriveBits({
        name: 'PBKDF2',
        salt,
        iterations: PASSWORD_ITERATIONS,
        hash: 'SHA-256'
    }, key, 256);
    return bytesToBase64(new Uint8Array(hash));
}

function getUserStorageKey(userId) {
    return `${STORAGE_KEY}-${userId}`;
}

// Recupera os cadastros do localStorage, que mantém os dados neste navegador.
function loadState() {
    try {
        const saved = localStorage.getItem(getUserStorageKey(activeUser.id));
        if (!saved) return;
        const parsed = JSON.parse(saved);
        if (!parsed || !Array.isArray(parsed.technicians) || !Array.isArray(parsed.services)) {
            throw new Error('Formato de dados inválido.');
        }
        let nextCode = parsed.services.reduce((highest, service) => {
            const match = /^OS-(\d+)$/i.exec(service.code || '');
            return match ? Math.max(highest, Number(match[1])) : highest;
        }, 0);
        state = {
            ...parsed,
            technicians: parsed.technicians.map(technician => ({
                ...technician,
                id: technician.id || newId(),
                name: String(technician.name || '').trim(),
                phone: String(technician.phone || '').trim(),
                email: String(technician.email || '').trim(),
                team: technician.team === 'outsourced' ? 'outsourced' : 'internal'
            })),
            services: parsed.services.map(service => {
                let code = service.code;
                if (!/^OS-\d+$/i.test(code || '')) {
                    nextCode += 1;
                    code = `OS-${String(nextCode).padStart(5, '0')}`;
                }
                return {
                    ...service,
                    id: service.id || newId(),
                    code,
                    status: STATUS_CLASS[service.status] ? service.status : 'Pendente',
                    materials: Array.isArray(service.materials) ? service.materials : []
                };
            })
        };
    } catch (error) {
        showToast('Não foi possível carregar os dados salvos. Os dados existentes foram preservados e não serão apagados.');
        console.error('Falha ao carregar os dados locais:', error);
    }
}

// Salva uma cópia atualizada dos dados; só troca o estado se o salvamento funcionar.
function persist(nextState) {
    try {
        localStorage.setItem(getUserStorageKey(activeUser.id), JSON.stringify(nextState));
        state = nextState;
        return true;
    } catch (error) {
        showToast('Não foi possível salvar no navegador. Verifique o espaço disponível e as permissões de armazenamento.');
        console.error('Falha ao salvar os dados locais:', error);
        return false;
    }
}

function updateUserDisplay(user) {
    const name = user.name || user.email;
    const initials = String(name).trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toLocaleUpperCase('pt-BR');
    document.querySelector('#current-user').textContent = name;
    document.querySelector('#user-avatar').textContent = initials;
    document.querySelector('#user-avatar').setAttribute('aria-label', `Usuário: ${name}`);
}

// Abre o painel após validar a conta e mantém os dados separados por usuário local.
function startSession(user, users) {
    try {
        const userStorageKey = getUserStorageKey(user.id);
        if (users[0] && users[0].id === user.id && localStorage.getItem(userStorageKey) === null) {
            const legacyData = localStorage.getItem(STORAGE_KEY);
            if (legacyData !== null) {
                localStorage.setItem(userStorageKey, legacyData);
                localStorage.removeItem(STORAGE_KEY);
            }
        }
        sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ userId: user.id }));
        activeUser = user;
        updateUserDisplay(user);
        authScreen.hidden = true;
        appShell.hidden = false;
        loadState();
        render();
        return true;
    } catch (error) {
        activeUser = null;
        appShell.hidden = true;
        authScreen.hidden = false;
        showAuthMessage('Não foi possível iniciar a sessão neste navegador.');
        console.error('Falha ao iniciar a sessão local:', error);
        return false;
    }
}

function setAuthMode(mode) {
    const showRegister = mode === 'register';
    document.querySelector('#login-panel').hidden = showRegister;
    document.querySelector('#register-panel').hidden = !showRegister;
    authMessage.hidden = true;
}

async function handleRegistration(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    const data = new FormData(form);
    const password = String(data.get('password'));
    if (password !== String(data.get('confirmPassword'))) {
        showAuthMessage('As senhas não coincidem.');
        return;
    }

    const users = readUsers();
    if (!users) return;
    const email = String(data.get('email')).trim().toLocaleLowerCase('pt-BR');
    if (users.some(user => user.email === email)) {
        showAuthMessage('Já existe uma conta cadastrada com este e-mail neste navegador.');
        return;
    }

    try {
        const salt = window.crypto.getRandomValues(new Uint8Array(16));
        const user = {
            id: newId(),
            name: String(data.get('name')).trim(),
            email,
            salt: bytesToBase64(salt),
            passwordHash: await hashPassword(password, salt)
        };
        const updatedUsers = [...users, user];
        if (saveUsers(updatedUsers) && startSession(user, updatedUsers)) {
            form.reset();
        }
    } catch (error) {
        showAuthMessage('Não foi possível proteger a senha neste navegador. Verifique se o navegador oferece suporte a Web Crypto.');
        console.error('Falha ao derivar o hash da senha:', error);
    }
}

async function handleLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    const users = readUsers();
    if (!users) return;
    const data = new FormData(form);
    const email = String(data.get('email')).trim().toLocaleLowerCase('pt-BR');
    const user = users.find(account => account.email === email);
    if (!user) {
        showAuthMessage('E-mail ou senha inválidos.');
        return;
    }

    try {
        const salt = base64ToBytes(user.salt);
        const passwordHash = await hashPassword(String(data.get('password')), salt);
        if (passwordHash !== user.passwordHash) {
            showAuthMessage('E-mail ou senha inválidos.');
            return;
        }
        startSession(user, users);
    } catch (error) {
        showAuthMessage('Não foi possível verificar a senha neste navegador.');
        console.error('Falha ao validar a senha local:', error);
    }
}

// Restaura a sessão da aba atual; sem sessão válida, mantém a tela de login aberta.
function initializeAuthentication() {
    const users = readUsers();
    if (!users) return;

    try {
        const savedSession = sessionStorage.getItem(SESSION_STORAGE_KEY);
        if (savedSession) {
            const session = JSON.parse(savedSession);
            const user = users.find(account => account.id === session.userId);
            if (user && startSession(user, users)) return;
            sessionStorage.removeItem(SESSION_STORAGE_KEY);
        }
    } catch (error) {
        showAuthMessage('A sessão salva não pôde ser restaurada. Entre novamente.');
        console.error('Falha ao restaurar a sessão local:', error);
    }
    authScreen.hidden = false;
    appShell.hidden = true;
}

function endSession() {
    try {
        sessionStorage.removeItem(SESSION_STORAGE_KEY);
        activeUser = null;
        state = { technicians: [], services: [] };
        editingTechnicianId = null;
        appShell.hidden = true;
        authScreen.hidden = false;
        document.querySelector('#login-form').reset();
        setAuthMode('login');
        showAuthMessage('Sessão encerrada.', true);
    } catch (error) {
        showToast('Não foi possível encerrar a sessão neste navegador.');
        console.error('Falha ao encerrar a sessão local:', error);
    }
}

// Cria identificadores únicos para técnicos e serviços.
function newId() {
    return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Monta uma data no formato AAAA-MM-DD usando o fuso horário local.
function localDateValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// Converte a data local para o formato usado pelo filtro de mês (AAAA-MM).
function localMonthValue(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

// Gera códigos sequenciais de ordem de serviço, sem reutilizar códigos existentes.
function nextServiceCode() {
    const highestCode = state.services.reduce((highest, service) => {
        const match = /^OS-(\d+)$/i.exec(service.code || '');
        return match ? Math.max(highest, Number(match[1])) : highest;
    }, 0);
    return `OS-${String(highestCode + 1).padStart(5, '0')}`;
}

function getServiceCode(service) {
    return service.code || `OS-${String(service.id || '').slice(-6).toUpperCase()}`;
}

function formatQuantity(value) {
    return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value);
}

// Converte datas para exibição e procura o nome do técnico vinculado ao serviço.
function formatDate(value) {
    if (!value) return '—';
    const parts = value.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : escapeHtml(value);
}

function getTechnicianName(id) {
    const technician = state.technicians.find(item => item.id === id);
    return technician ? technician.name : 'Técnico não encontrado';
}

function getTechnicianTeam(id) {
    const technician = state.technicians.find(item => item.id === id);
    return technician?.team === 'outsourced' ? 'outsourced' : 'internal';
}

function getTechnicianTeamLabel(id) {
    return TEAM_LABELS[getTechnicianTeam(id)];
}

function matchesTechnicianFilter(technicianId, filter) {
    if (!filter) return true;
    if (filter === 'team:internal') return getTechnicianTeam(technicianId) === 'internal';
    if (filter === 'team:outsourced') return getTechnicianTeam(technicianId) === 'outsourced';
    return technicianId === filter;
}

function getTechnicianFilterLabel(filter) {
    if (filter === 'team:internal') return TEAM_LABELS.internal;
    if (filter === 'team:outsourced') return TEAM_LABELS.outsourced;
    return state.technicians.find(technician => technician.id === filter)?.name || 'Todos os técnicos';
}

function buildTechnicianFilterOptions() {
    const internal = state.technicians.filter(technician => technician.team !== 'outsourced');
    const outsourced = state.technicians.filter(technician => technician.team === 'outsourced');
    const buildOptions = technicians => technicians
        .map(technician => `<option value="${escapeHtml(technician.id)}">${escapeHtml(technician.name)}</option>`)
        .join('');
    let html = '<option value="">Todos os técnicos</option>';
    html += `<option value="team:internal">${TEAM_LABELS.internal}</option>`;
    html += `<option value="team:outsourced">${TEAM_LABELS.outsourced}</option>`;
    if (internal.length) html += `<optgroup label="${TEAM_LABELS.internal}">${buildOptions(internal)}</optgroup>`;
    if (outsourced.length) html += `<optgroup label="${TEAM_LABELS.outsourced}">${buildOptions(outsourced)}</optgroup>`;
    return html;
}

// Soma as quantidades de materiais de um serviço.
function getMaterialCount(service) {
    return (Array.isArray(service.materials) ? service.materials : [])
        .reduce((total, item) => total + (Number(item.quantity) || 0), 0);
}

// Cria as células de uma linha de serviço; o conteúdo dinâmico é escapado por segurança.
function serviceRow(service, includeActions) {
    const statusClass = STATUS_CLASS[service.status] || 'status-pendente';
    const materials = Array.isArray(service.materials) ? service.materials : [];
    const actionCell = includeActions
        ? `<td><div class="row-actions">
            <button class="edit-button" type="button" data-edit-service="${escapeHtml(service.id)}" aria-label="Editar serviço" title="Editar serviço">✎</button>
            <button class="delete-button" type="button" data-delete-service="${escapeHtml(service.id)}" aria-label="Excluir serviço" title="Excluir serviço">×</button>
        </div></td>`
        : '';
    return `<tr>
        <td><span class="cell-primary">${escapeHtml(service.client)}</span><span class="cell-secondary">${escapeHtml(getServiceCode(service))} · ${escapeHtml(service.type)}</span></td>
        <td><span class="cell-primary">${escapeHtml(getTechnicianName(service.technicianId))}</span><span class="cell-secondary">${escapeHtml(getTechnicianTeamLabel(service.technicianId))}</span></td>
        <td>${formatDate(service.date)}</td>
        ${includeActions ? `<td>${materials.length ? `${materials.length} ${materials.length === 1 ? 'item' : 'itens'}` : '—'}</td>` : ''}
        <td><span class="status-badge ${statusClass}">${escapeHtml(service.status || 'Pendente')}</span></td>
        ${actionCell}
    </tr>`;
}

// Atualiza os números dos cartões de resumo a partir do estado atual.
function updateStats() {
    document.querySelector('#stat-services').textContent = state.services.length;
    document.querySelector('#stat-completed').textContent = state.services.filter(item => item.status === 'Concluído').length;
    document.querySelector('#stat-progress').textContent = state.services.filter(item => item.status === 'Em andamento').length;
    document.querySelector('#stat-technicians').textContent = state.technicians.length;
}

// Mostra até cinco serviços mais recentes no painel inicial.
function updateRecentServices() {
    const recent = [...state.services]
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))
        .slice(0, 5);
    document.querySelector('#recent-services').innerHTML = recent.map(item => serviceRow(item, false)).join('');
    document.querySelector('#recent-empty').classList.toggle('visible', recent.length === 0);
}

// Aplica busca e filtro de status antes de desenhar a tabela de serviços.
function updateServicesTable() {
    const query = document.querySelector('#service-search').value.trim().toLocaleLowerCase('pt-BR');
    const status = document.querySelector('#service-status-filter').value;
    const technicianFilter = document.querySelector('#service-technician-filter')?.value || '';
    const filtered = [...state.services]
        .filter(service => !status || service.status === status)
        .filter(service => matchesTechnicianFilter(service.technicianId, technicianFilter))
        .filter(service => {
            const values = [
                service.client,
                service.type,
                getTechnicianName(service.technicianId),
                getTechnicianTeamLabel(service.technicianId)
            ];
            return values.some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(query));
        })
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    document.querySelector('#services-table').innerHTML = filtered.map(item => serviceRow(item, true)).join('');
    document.querySelector('#services-empty').classList.toggle('visible', filtered.length === 0);
}

// Desenha a equipe e sincroniza o seletor de técnicos do formulário de serviço.
function updateTechnicians() {
    const list = document.querySelector('#technician-list');
    const renderTechnicianItem = technician => {
        const initials = String(technician.name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toLocaleUpperCase('pt-BR');
        const contact = `${technician.phone || technician.email || 'Sem contato informado'} · ${TEAM_LABELS[technician.team] || TEAM_LABELS.internal}`;
        const hasServices = state.services.some(service => service.technicianId === technician.id);
        const deleteButton = hasServices ? '' : `<button class="delete-button" type="button" data-delete-technician="${escapeHtml(technician.id)}" aria-label="Excluir técnico" title="Excluir técnico">×</button>`;
        return `<div class="technician-item">
            <span class="technician-avatar">${escapeHtml(initials)}</span>
            <span class="technician-info"><strong>${escapeHtml(technician.name)}</strong><small>${escapeHtml(contact)}</small></span>
            <button class="edit-button" type="button" data-edit-technician="${escapeHtml(technician.id)}" aria-label="Editar técnico" title="Editar técnico">✎</button>
            ${deleteButton}
        </div>`;
    };
    const renderTeam = (team, label) => {
        const technicians = state.technicians.filter(technician => (technician.team || 'internal') === team);
        if (technicians.length === 0) return '';
        return `<div class="report-section-heading"><h3>${label}</h3><p>${technicians.length} ${technicians.length === 1 ? 'profissional' : 'profissionais'}</p></div>
            ${technicians.map(renderTechnicianItem).join('')}`;
    };
    list.innerHTML = renderTeam('internal', TEAM_LABELS.internal)
        + renderTeam('outsourced', TEAM_LABELS.outsourced);
    document.querySelector('#technicians-empty').classList.toggle('visible', state.technicians.length === 0);
    document.querySelector('#technician-count').textContent = `${state.technicians.length} ${state.technicians.length === 1 ? 'profissional' : 'profissionais'}`;

    const select = document.querySelector('#service-technician');
    const currentValue = select.value;
    const internal = state.technicians.filter(technician => technician.team !== 'outsourced');
    const outsourced = state.technicians.filter(technician => technician.team === 'outsourced');
    const buildOptions = technicians => technicians
        .map(technician => `<option value="${escapeHtml(technician.id)}">${escapeHtml(technician.name)}</option>`)
        .join('');
    select.innerHTML = '<option value="">Selecione o técnico</option>'
        + (internal.length ? `<optgroup label="${TEAM_LABELS.internal}">${buildOptions(internal)}</optgroup>` : '')
        + (outsourced.length ? `<optgroup label="${TEAM_LABELS.outsourced}">${buildOptions(outsourced)}</optgroup>` : '');
    if (state.technicians.some(item => item.id === currentValue)) select.value = currentValue;

    const reportFilter = document.querySelector('#report-technician-filter');
    const selectedTechnician = reportFilter.value;
    reportFilter.innerHTML = buildTechnicianFilterOptions();
    if (selectedTechnician === 'team:internal' || selectedTechnician === 'team:outsourced'
        || state.technicians.some(item => item.id === selectedTechnician)) reportFilter.value = selectedTechnician;

    const materialsFilter = document.querySelector('#materials-technician-filter');
    const materialsTechnician = materialsFilter.value;
    materialsFilter.innerHTML = buildTechnicianFilterOptions();
    if (materialsTechnician === 'team:internal' || materialsTechnician === 'team:outsourced'
        || state.technicians.some(item => item.id === materialsTechnician)) materialsFilter.value = materialsTechnician;

    const servicesFilter = document.querySelector('#service-technician-filter');
    const servicesTechnician = servicesFilter.value;
    servicesFilter.innerHTML = buildTechnicianFilterOptions();
    if (servicesTechnician === 'team:internal' || servicesTechnician === 'team:outsourced'
        || state.technicians.some(item => item.id === servicesTechnician)) servicesFilter.value = servicesTechnician;
}

// Agrupa as quantidades por nome e unidade para reaproveitar nos relatórios.
function aggregateMaterials(services) {
    const totals = new Map();
    services.forEach(service => {
        const countedForService = new Set();
        (Array.isArray(service.materials) ? service.materials : []).forEach(material => {
            const name = String(material.name || '').trim();
            const unit = String(material.unit || 'un');
            const key = `${name.toLocaleLowerCase('pt-BR')}|${unit}`;
            const current = totals.get(key) || { name, unit, quantity: 0, services: 0 };
            current.quantity += Number(material.quantity) || 0;
            if (!countedForService.has(key)) {
                current.services += 1;
                countedForService.add(key);
            }
            totals.set(key, current);
        });
    });
    return [...totals.values()].sort((first, second) => first.name.localeCompare(second.name, 'pt-BR'));
}

// Aplica os filtros do mini menu e atualiza os totais gerais e por técnico.
function updateMaterials() {
    const month = document.querySelector('#materials-month-filter').value;
    const technicianFilter = document.querySelector('#materials-technician-filter').value;
    const monthServices = state.services.filter(service => (
        service.date
        && service.date.slice(0, 7) === month
        && matchesTechnicianFilter(service.technicianId, technicianFilter)
    ));
    const items = aggregateMaterials(monthServices);
    document.querySelector('#materials-table').innerHTML = items.map(item => `<tr>
        <td><span class="cell-primary">${escapeHtml(item.name)}</span></td>
        <td>${formatQuantity(item.quantity)}</td>
        <td>${escapeHtml(item.unit)}</td>
        <td>${item.services}</td>
    </tr>`).join('');
    document.querySelector('#materials-summary').textContent = `${items.length} ${items.length === 1 ? 'tipo de material' : 'tipos de material'}`;
    document.querySelector('#materials-empty').classList.toggle('visible', items.length === 0);

    const selectedLabel = getTechnicianFilterLabel(technicianFilter);
    const monthLabel = month
        ? new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(`${month}-02T12:00:00`))
        : 'mês não selecionado';
    document.querySelector('#materials-filter-summary').textContent = `${selectedLabel} · ${monthLabel}`;

    const technicianGroups = new Map();
    monthServices.forEach(service => {
        const id = service.technicianId || 'unknown';
        if (!technicianGroups.has(id)) {
            technicianGroups.set(id, { name: getTechnicianName(service.technicianId), services: [] });
        }
        technicianGroups.get(id).services.push(service);
    });
    const technicianRows = [...technicianGroups.values()]
        .flatMap(group => aggregateMaterials(group.services).map(material => ({ ...material, technician: group.name })))
        .sort((first, second) => first.technician.localeCompare(second.technician, 'pt-BR')
            || first.name.localeCompare(second.name, 'pt-BR'));
    document.querySelector('#materials-technician-table').innerHTML = technicianRows.map(item => `<tr>
        <td><span class="cell-primary">${escapeHtml(item.technician)}</span></td>
        <td>${escapeHtml(item.name)}</td>
        <td>${formatQuantity(item.quantity)}</td>
        <td>${escapeHtml(item.unit)}</td>
        <td>${item.services}</td>
    </tr>`).join('');
    document.querySelector('#materials-technician-empty').classList.toggle('visible', technicianRows.length === 0);
}

// Compara serviços para formar a fila em ordem de execução e, em empate, de cadastro.
function compareQueueOrder(first, second) {
    const dateOrder = String(first.service.date || '').localeCompare(String(second.service.date || ''));
    if (dateOrder) return dateOrder;

    const firstCreated = Date.parse(first.service.createdAt || '');
    const secondCreated = Date.parse(second.service.createdAt || '');
    if (Number.isFinite(firstCreated) && Number.isFinite(secondCreated) && firstCreated !== secondCreated) {
        return firstCreated - secondCreated;
    }

    const firstCode = /^OS-(\d+)$/i.exec(getServiceCode(first.service));
    const secondCode = /^OS-(\d+)$/i.exec(getServiceCode(second.service));
    if (firstCode && secondCode && firstCode[1] !== secondCode[1]) {
        return Number(firstCode[1]) - Number(secondCode[1]);
    }
    return second.index - first.index;
}

// Calcula os limites de data conforme o filtro mensal, diário ou quinzenal.
function getReportPeriod() {
    const periodType = document.querySelector('#report-period-type').value;
    const monthValue = document.querySelector('#report-month-filter').value;
    const dateValue = document.querySelector('#report-date-filter').value;

    if (periodType === 'month') {
        if (!monthValue) return { start: '', end: '', label: 'Selecione um mês' };
        const [year, month] = monthValue.split('-').map(Number);
        const lastDay = new Date(year, month, 0).getDate();
        const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })
            .format(new Date(year, month - 1, 1));
        return {
            start: `${monthValue}-01`,
            end: `${monthValue}-${String(lastDay).padStart(2, '0')}`,
            label: monthName
        };
    }

    if (!dateValue) return { start: '', end: '', label: 'Selecione uma data' };
    if (periodType === 'day') {
        return { start: dateValue, end: dateValue, label: formatDate(dateValue) };
    }

    const [year, month, day] = dateValue.split('-').map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    const firstFortnight = day <= 15;
    const startDay = firstFortnight ? 1 : 16;
    const endDay = firstFortnight ? 15 : lastDay;
    const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })
        .format(new Date(year, month - 1, 1));
    return {
        start: `${year}-${String(month).padStart(2, '0')}-${String(startDay).padStart(2, '0')}`,
        end: `${year}-${String(month).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`,
        label: `${firstFortnight ? '1ª quinzena (1 a 15)' : `2ª quinzena (16 a ${lastDay})`} de ${monthName}`
    };
}

function updateReportPeriodControls() {
    const isMonthly = document.querySelector('#report-period-type').value === 'month';
    const isFortnight = document.querySelector('#report-period-type').value === 'fortnight';
    document.querySelector('#report-month-field').hidden = !isMonthly;
    document.querySelector('#report-date-field').hidden = isMonthly;
    document.querySelector('#report-period-help').hidden = !isFortnight;
    updateTechnicianReport();
}

// Filtra serviços concluídos por técnico e período e atualiza o relatório detalhado.
function updateTechnicianReport() {
    const technicianFilter = document.querySelector('#report-technician-filter').value;
    const period = getReportPeriod();
    const services = state.services
        .map((service, index) => ({ service, index }))
        .filter(({ service }) => service.status === 'Concluído')
        .filter(({ service }) => period.start && service.date >= period.start && service.date <= period.end)
        .filter(({ service }) => matchesTechnicianFilter(service.technicianId, technicianFilter))
        .sort(compareQueueOrder);

    document.querySelector('#report-service-count').textContent = services.length;
    const selectedLabel = getTechnicianFilterLabel(technicianFilter);
    const reportSummary = `Técnico: ${selectedLabel} · Período: ${period.label}`;
    document.querySelector('#report-filter-summary').textContent = reportSummary;
    document.querySelector('#report-print-summary').textContent = reportSummary;

    const materials = aggregateMaterials(services.map(({ service }) => service));
    document.querySelector('#report-materials-table').innerHTML = materials.map(material => `<tr>
        <td><span class="cell-primary">${escapeHtml(material.name)}</span></td>
        <td>${formatQuantity(material.quantity)}</td>
        <td>${escapeHtml(material.unit)}</td>
    </tr>`).join('');
    document.querySelector('#report-materials-empty').classList.toggle('visible', materials.length === 0);

    const technicianGroups = new Map();
    services.forEach(({ service }) => {
        const key = service.technicianId || 'unknown';
        if (!technicianGroups.has(key)) {
            technicianGroups.set(key, { name: getTechnicianName(service.technicianId), services: [] });
        }
        technicianGroups.get(key).services.push(service);
    });
    document.querySelector('#report-technician-breakdown').innerHTML = [...technicianGroups.values()]
        .map(group => {
            const technicianMaterials = aggregateMaterials(group.services);
            const materialsTable = technicianMaterials.length
                ? `<div class="table-wrap"><table>
                    <thead><tr><th>MATERIAL</th><th>QUANTIDADE</th><th>UNIDADE</th></tr></thead>
                    <tbody>${technicianMaterials.map(material => `<tr>
                        <td>${escapeHtml(material.name)}</td>
                        <td>${formatQuantity(material.quantity)}</td>
                        <td>${escapeHtml(material.unit)}</td>
                    </tr>`).join('')}</tbody>
                </table></div>`
                : '<p class="report-tech-empty">Nenhum material informado para este técnico.</p>';
            return `<article class="report-tech-card">
                <div class="report-tech-heading">
                    <h4>${escapeHtml(group.name)}</h4>
                    <span class="report-tech-count">${group.services.length} ${group.services.length === 1 ? 'serviço' : 'serviços'}</span>
                </div>
                ${materialsTable}
            </article>`;
        }).join('');
    document.querySelector('#report-breakdown-empty').classList.toggle('visible', services.length === 0);

    document.querySelector('#report-service-queue').innerHTML = services.map(({ service }, index) => {
        const usedMaterials = (Array.isArray(service.materials) ? service.materials : [])
            .map(material => `${escapeHtml(material.name)}: ${formatQuantity(Number(material.quantity) || 0)} ${escapeHtml(material.unit || 'un')}`)
            .join(' · ');
        return `<tr>
            <td><span class="queue-order">${index + 1}</span></td>
            <td><span class="cell-primary">${escapeHtml(service.client)}</span></td>
            <td>${escapeHtml(getTechnicianName(service.technicianId))}</td>
            <td>${formatDate(service.date)}</td>
            <td>${usedMaterials || '—'}</td>
        </tr>`;
    }).join('');
    document.querySelector('#report-queue-empty').classList.toggle('visible', services.length === 0);
}

// Abre a impressão apenas do relatório; o navegador permite salvá-la como PDF.
function exportReportPDF() {
    const period = getReportPeriod();
    const technicianFilter = document.querySelector('#report-technician-filter').value;
    const selectedLabel = getTechnicianFilterLabel(technicianFilter);
    const filename = `${selectedLabel}-${period.start}-${period.end}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9-]+/g, '-')
        .replace(/-+/g, '-');
    const previousTitle = document.title;
    document.title = `Relatorio-IlhasNet-${filename}`;
    window.addEventListener('afterprint', () => { document.title = previousTitle; }, { once: true });
    window.print();
}

// Atualiza todas as áreas dependentes dos dados após uma inclusão ou exclusão.
function render() {
    updateStats();
    updateRecentServices();
    updateServicesTable();
    updateTechnicians();
    updateMaterials();
    updateTechnicianReport();
}

// Cria no formulário uma nova linha de campos para informar material consumido.
function addMaterialRow() {
    const row = document.createElement('div');
    row.className = 'material-row';
    row.innerHTML = `
        <input name="materialName" type="text" placeholder="Material" aria-label="Nome do material" maxlength="80">
        <input name="materialQuantity" type="number" placeholder="Qtd." aria-label="Quantidade" min="0.01" step="0.01">
        <select name="materialUnit" aria-label="Unidade">
            <option value="un">Unidade</option><option value="m">Metro</option><option value="m²">m²</option>
            <option value="kg">Kg</option><option value="cx">Caixa</option><option value="rolo">Rolo</option>
        </select>
        <button class="remove-material" type="button" aria-label="Remover material">×</button>`;
    document.querySelector('#material-rows').append(row);
}

// Valida se há técnico cadastrado, limpa o formulário e abre a janela de serviço.
function openServiceDialog() {
    if (state.technicians.length === 0) {
        showToast('Cadastre um técnico antes de registrar um serviço.');
        setView('technicians');
        return;
    }
    const form = document.querySelector('#service-form');
    editingServiceId = null;
    form.reset();
    form.elements.date.value = localDateValue(new Date());
    document.querySelector('#material-rows').replaceChildren();
    document.querySelector('#service-dialog-eyebrow').textContent = 'NOVO ATENDIMENTO';
    document.querySelector('#service-dialog-title').textContent = 'Registrar serviço';
    document.querySelector('#service-submit-button').textContent = 'Salvar serviço';
    serviceDialog.showModal();
}

// Carrega os dados do serviço selecionado no formulário para que possam ser corrigidos.
function editService(serviceId) {
    const service = state.services.find(item => item.id === serviceId);
    if (!service) {
        showToast('Não foi possível encontrar o serviço para edição.');
        return;
    }

    const form = document.querySelector('#service-form');
    form.reset();
    document.querySelector('#material-rows').replaceChildren();
    form.elements.client.value = service.client || '';
    form.elements.type.value = service.type || '';
    form.elements.technicianId.value = service.technicianId || '';
    form.elements.date.value = service.date || '';
    form.elements.status.value = service.status || 'Pendente';
    form.elements.address.value = service.address || '';

    (Array.isArray(service.materials) ? service.materials : []).forEach(material => {
        addMaterialRow();
        const row = document.querySelector('#material-rows').lastElementChild;
        row.querySelector('[name="materialName"]').value = material.name || '';
        row.querySelector('[name="materialQuantity"]').value = material.quantity ?? '';
        row.querySelector('[name="materialUnit"]').value = material.unit || 'un';
    });

    editingServiceId = service.id;
    document.querySelector('#service-dialog-eyebrow').textContent = `EDITANDO ${getServiceCode(service)}`;
    document.querySelector('#service-dialog-title').textContent = 'Editar serviço';
    document.querySelector('#service-submit-button').textContent = 'Salvar alterações';
    serviceDialog.showModal();
}

// Alterna a seção visível e atualiza o título e o item selecionado no menu.
function setView(view) {
    const safeView = VIEW_INFO[view] ? view : 'dashboard';
    document.querySelectorAll('.view-panel').forEach(panel => {
        const active = panel.id === `view-${safeView}`;
        panel.classList.toggle('active', active);
        panel.hidden = !active;
    });
    document.querySelectorAll('.nav-link').forEach(button => button.classList.toggle('active', button.dataset.view === safeView));
    document.querySelector('#page-title').textContent = VIEW_INFO[safeView][0];
    document.querySelector('#breadcrumb-current').textContent = VIEW_INFO[safeView][0];
    document.querySelector('#page-subtitle').textContent = VIEW_INFO[safeView][1];
    document.title = `IlhasNet | ${VIEW_INFO[safeView][0]}`;
}

// Valida o formulário e cria um novo serviço ou atualiza o que está em edição.
function handleServiceSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    const data = new FormData(form);
    const technicianId = String(data.get('technicianId'));
    if (!state.technicians.some(technician => technician.id === technicianId)) {
        showToast('Selecione um técnico cadastrado.');
        return;
    }
    const status = String(data.get('status'));
    if (!STATUS_CLASS[status]) {
        showToast('Selecione um status válido.');
        return;
    }

    const materialRows = [...document.querySelectorAll('.material-row')];
    const materials = [];
    for (const row of materialRows) {
        const name = row.querySelector('[name="materialName"]').value.trim();
        const quantityField = row.querySelector('[name="materialQuantity"]');
        const quantity = Number(quantityField.value);
        if (!name && !quantityField.value) continue;
        if (!name || !Number.isFinite(quantity) || quantity <= 0) {
            showToast('Preencha o nome e uma quantidade maior que zero para cada material.');
            return;
        }
        materials.push({
            name,
            quantity,
            unit: row.querySelector('[name="materialUnit"]').value
        });
    }

    const existingService = editingServiceId
        ? state.services.find(item => item.id === editingServiceId)
        : null;
    if (editingServiceId && !existingService) {
        showToast('O serviço não está mais disponível para atualização.');
        return;
    }
    const service = {
        id: existingService ? existingService.id : newId(),
        code: existingService ? getServiceCode(existingService) : nextServiceCode(),
        createdAt: existingService ? existingService.createdAt : new Date().toISOString(),
        client: String(data.get('client')).trim(),
        type: String(data.get('type')).trim(),
        technicianId: String(data.get('technicianId')),
        date: String(data.get('date')),
        status: String(data.get('status')),
        address: String(data.get('address')).trim(),
        materials
    };
    const services = existingService
        ? state.services.map(item => item.id === existingService.id ? service : item)
        : [service, ...state.services];
    if (persist({ ...state, services })) {
        const wasEditing = Boolean(existingService);
        editingServiceId = null;
        render();
        serviceDialog.close();
        showToast(wasEditing ? 'Serviço atualizado com sucesso.' : 'Serviço registrado com sucesso.', true);
    }
}

// Exibe a data de hoje no cabeçalho, conforme o idioma e o fuso do navegador.
document.querySelector('#today-label').textContent = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
}).format(new Date());

// Inicialização: carrega os dados salvos, desenha a interface e conecta os eventos.
document.querySelector('#report-month-filter').value = localMonthValue(new Date());
document.querySelector('#report-date-filter').value = localDateValue(new Date());
document.querySelector('#materials-month-filter').value = localMonthValue(new Date());

// Conecta a entrada, o cadastro, a troca entre formulários e o encerramento da sessão.
document.querySelector('#login-form').addEventListener('submit', handleLogin);
document.querySelector('#register-form').addEventListener('submit', handleRegistration);
document.querySelectorAll('[data-auth-mode]').forEach(button => {
    button.addEventListener('click', () => setAuthMode(button.dataset.authMode));
});
document.querySelector('#logout-button').addEventListener('click', endSession);

// Cada botão do menu mostra a tela indicada em seu atributo data-view.
document.querySelectorAll('.nav-link').forEach(button => {
    button.addEventListener('click', () => setView(button.dataset.view));
});

document.querySelector('#brand-link').addEventListener('click', event => {
    event.preventDefault();
    setView('dashboard');
});

// Atalhos que apontam para telas usam data-go para selecionar a seção de destino.
document.querySelectorAll('[data-go]').forEach(button => {
    button.addEventListener('click', () => setView(button.dataset.go));
});

// Botões de criação abrem o formulário de serviço.
document.querySelectorAll('[data-open-service]').forEach(button => {
    button.addEventListener('click', openServiceDialog);
});

// Os botões de fechar ocultam a janela modal sem salvar.
document.querySelectorAll('[data-close-dialog]').forEach(button => {
    button.addEventListener('click', () => serviceDialog.close());
});

// Liga os eventos do formulário de serviço e dos campos dinâmicos de materiais.
document.querySelector('#service-form').addEventListener('submit', handleServiceSubmit);
document.querySelector('#add-material').addEventListener('click', addMaterialRow);
// Delegação de evento: um único listener atende também às linhas criadas depois.
document.querySelector('#material-rows').addEventListener('click', event => {
    const button = event.target.closest('.remove-material');
    if (button) button.closest('.material-row').remove();
});

// Ao enviar, valida e registra um técnico; FormData reúne os campos do formulário.
function resetTechnicianForm() {
    editingTechnicianId = null;
    const form = document.querySelector('#technician-form');
    form.reset();
    document.querySelector('#technician-submit-button').textContent = 'Cadastrar técnico';
    document.querySelector('#technician-cancel-edit').hidden = true;
    document.querySelector('#technician-form').closest('.form-panel').querySelector('h2').textContent = 'Novo técnico';
}

function editTechnician(technicianId) {
    const technician = state.technicians.find(item => item.id === technicianId);
    if (!technician) {
        showToast('Não foi possível encontrar o técnico para edição.');
        return;
    }
    editingTechnicianId = technicianId;
    const form = document.querySelector('#technician-form');
    form.elements.name.value = technician.name || '';
    form.elements.phone.value = technician.phone || '';
    form.elements.email.value = technician.email || '';
    form.elements.team.value = technician.team === 'outsourced' ? 'outsourced' : 'internal';
    document.querySelector('#technician-submit-button').textContent = 'Salvar alterações';
    document.querySelector('#technician-cancel-edit').hidden = false;
    document.querySelector('#technician-form').closest('.form-panel').querySelector('h2').textContent = 'Editar técnico';
    form.elements.name.focus();
}

document.querySelector('#technician-form').addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const existingTechnician = editingTechnicianId
        ? state.technicians.find(technician => technician.id === editingTechnicianId)
        : null;
    if (editingTechnicianId && !existingTechnician) {
        showToast('O técnico não está mais disponível para atualização.');
        resetTechnicianForm();
        return;
    }
    const technician = {
        id: existingTechnician ? existingTechnician.id : newId(),
        name: String(data.get('name')).trim(),
        phone: String(data.get('phone')).trim(),
        email: String(data.get('email')).trim(),
        team: data.get('team') === 'outsourced' ? 'outsourced' : 'internal'
    };
    if (!technician.name) {
        showToast('Informe o nome do técnico.');
        form.elements.name.focus();
        return;
    }
    const technicians = existingTechnician
        ? state.technicians.map(item => item.id === existingTechnician.id ? technician : item)
        : [...state.technicians, technician];
    if (persist({ ...state, technicians })) {
        resetTechnicianForm();
        render();
        showToast(existingTechnician ? 'Técnico atualizado com sucesso.' : 'Técnico cadastrado com sucesso.', true);
    }
});

document.querySelector('#technician-cancel-edit').addEventListener('click', resetTechnicianForm);

// Atualiza os resultados quando o texto de busca ou o filtro de status muda.
document.querySelector('#service-search').addEventListener('input', updateServicesTable);
document.querySelector('#service-status-filter').addEventListener('change', updateServicesTable);
document.querySelector('#service-technician-filter').addEventListener('change', updateServicesTable);
document.querySelector('#report-technician-filter').addEventListener('change', updateTechnicianReport);
document.querySelector('#report-period-type').addEventListener('change', updateReportPeriodControls);
document.querySelector('#report-month-filter').addEventListener('input', updateTechnicianReport);
document.querySelector('#report-date-filter').addEventListener('input', updateTechnicianReport);
document.querySelector('#export-report-pdf').addEventListener('click', exportReportPDF);
document.querySelector('#materials-month-filter').addEventListener('input', updateMaterials);
document.querySelector('#materials-technician-filter').addEventListener('change', updateMaterials);
document.querySelector('#materials-filter-reset').addEventListener('click', () => {
    document.querySelector('#materials-month-filter').value = localMonthValue(new Date());
    document.querySelector('#materials-technician-filter').value = '';
    updateMaterials();
    document.querySelector('#materials-filter-menu').open = false;
});
document.querySelector('#report-filter-reset').addEventListener('click', () => {
    document.querySelector('#report-technician-filter').value = '';
    document.querySelector('#report-period-type').value = 'month';
    document.querySelector('#report-month-filter').value = localMonthValue(new Date());
    document.querySelector('#report-date-filter').value = localDateValue(new Date());
    updateReportPeriodControls();
    document.querySelector('#report-filter-menu').open = false;
});
document.addEventListener('click', event => {
    ['#materials-filter-menu', '#report-filter-menu'].forEach(selector => {
        const filterMenu = document.querySelector(selector);
        if (filterMenu.open && !filterMenu.contains(event.target)) filterMenu.open = false;
    });
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
        document.querySelector('#materials-filter-menu').open = false;
        document.querySelector('#report-filter-menu').open = false;
    }
});

// Delegação de eventos para editar ou excluir serviços da tabela.
document.querySelector('#services-table').addEventListener('click', event => {
    const editButton = event.target.closest('[data-edit-service]');
    if (editButton) {
        editService(editButton.dataset.editService);
        return;
    }

    const deleteButton = event.target.closest('[data-delete-service]');
    if (!deleteButton) return;
    if (!window.confirm('Deseja excluir este serviço e seus materiais registrados?')) return;
    const services = state.services.filter(service => service.id !== deleteButton.dataset.deleteService);
    if (persist({ ...state, services })) {
        render();
        showToast('Serviço excluído.', true);
    }
});

// Permite excluir técnicos sem serviços associados, também após confirmação.
document.querySelector('#technician-list').addEventListener('click', event => {
    const editButton = event.target.closest('[data-edit-technician]');
    if (editButton) {
        setView('technicians');
        editTechnician(editButton.dataset.editTechnician);
        return;
    }

    const button = event.target.closest('[data-delete-technician]');
    if (!button) return;
    const id = button.dataset.deleteTechnician;
    if (state.services.some(service => service.technicianId === id)) {
        showToast('Este técnico está associado a um serviço e não pode ser excluído.');
        return;
    }
    if (!window.confirm('Deseja excluir este técnico?')) return;
    const technicians = state.technicians.filter(technician => technician.id !== id);
    if (persist({ ...state, technicians })) {
        render();
        showToast('Técnico excluído.', true);
    }
});

// Sem uma sessão válida, a tela de autenticação permanece visível.
initializeAuthentication();
