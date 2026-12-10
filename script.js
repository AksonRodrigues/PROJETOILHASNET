// Chaves e rótulos que padronizam armazenamento, status e nomes das telas.
const STORAGE_KEY = 'ilhasnet-field-management-v1';
const STATUS_CLASS = {
    'Concluído': 'status-concluido',
    'Em andamento': 'status-andamento',
    'Pendente': 'status-pendente'
};
const VIEW_INFO = {
    dashboard: ['Visão geral', 'Acompanhe a produtividade e as atividades da equipe.'],
    services: ['Serviços', 'Consulte e gerencie os atendimentos da operação.'],
    technicians: ['Técnicos', 'Organize os profissionais da sua equipe de campo.'],
    materials: ['Materiais', 'Acompanhe o consumo registrado nos atendimentos.']
};

const toast = document.querySelector('#toast');
const serviceDialog = document.querySelector('#service-dialog');
// state mantém os dados em memória enquanto a página está aberta.
let state = { technicians: [], services: [] };
let toastTimer;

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

// Recupera os cadastros do localStorage, que mantém os dados neste navegador.
function loadState() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (!saved) return;
        const parsed = JSON.parse(saved);
        if (!parsed || !Array.isArray(parsed.technicians) || !Array.isArray(parsed.services)) {
            throw new Error('Formato de dados inválido.');
        }
        state = {
            ...parsed,
            services: parsed.services.map((service, index) => ({
                ...service,
                code: service.code || `OS-${String(parsed.services.length - index).padStart(5, '0')}`
            }))
        };
    } catch (error) {
        showToast('Não foi possível carregar os dados salvos. Os dados existentes foram preservados e não serão apagados.');
        console.error('Falha ao carregar os dados locais:', error);
    }
}

// Salva uma cópia atualizada dos dados; só troca o estado se o salvamento funcionar.
function persist(nextState) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
        state = nextState;
        return true;
    } catch (error) {
        showToast('Não foi possível salvar no navegador. Verifique o espaço disponível e as permissões de armazenamento.');
        console.error('Falha ao salvar os dados locais:', error);
        return false;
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
        ? `<td><button class="delete-button" type="button" data-delete-service="${escapeHtml(service.id)}" aria-label="Excluir serviço" title="Excluir serviço">×</button></td>`
        : '';
    return `<tr>
        <td><span class="cell-primary">${escapeHtml(service.client)}</span><span class="cell-secondary">${escapeHtml(getServiceCode(service))} · ${escapeHtml(service.type)}</span></td>
        <td>${escapeHtml(getTechnicianName(service.technicianId))}</td>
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
    const filtered = [...state.services]
        .filter(service => !status || service.status === status)
        .filter(service => {
            const values = [service.client, service.type, getTechnicianName(service.technicianId)];
            return values.some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(query));
        })
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    document.querySelector('#services-table').innerHTML = filtered.map(item => serviceRow(item, true)).join('');
    document.querySelector('#services-empty').classList.toggle('visible', filtered.length === 0);
}

// Desenha a equipe e sincroniza o seletor de técnicos do formulário de serviço.
function updateTechnicians() {
    const list = document.querySelector('#technician-list');
    list.innerHTML = [...state.technicians].map(technician => {
        const initials = String(technician.name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toLocaleUpperCase('pt-BR');
        const contact = technician.phone || technician.email || 'Sem contato informado';
        const hasServices = state.services.some(service => service.technicianId === technician.id);
        const deleteButton = hasServices
            ? ''
            : `<button class="delete-button" type="button" data-delete-technician="${escapeHtml(technician.id)}" aria-label="Excluir técnico" title="Excluir técnico">×</button>`;
        return `<div class="technician-item">
            <span class="technician-avatar">${escapeHtml(initials)}</span>
            <span class="technician-info"><strong>${escapeHtml(technician.name)}</strong><small>${escapeHtml(contact)}</small></span>
            ${deleteButton}
        </div>`;
    }).join('');
    document.querySelector('#technicians-empty').classList.toggle('visible', state.technicians.length === 0);
    document.querySelector('#technician-count').textContent = `${state.technicians.length} ${state.technicians.length === 1 ? 'profissional' : 'profissionais'}`;

    const select = document.querySelector('#service-technician');
    const currentValue = select.value;
    select.innerHTML = '<option value="">Selecione o técnico</option>' + state.technicians
        .map(technician => `<option value="${escapeHtml(technician.id)}">${escapeHtml(technician.name)}</option>`)
        .join('');
    if (state.technicians.some(item => item.id === currentValue)) select.value = currentValue;

    const reportFilter = document.querySelector('#report-technician-filter');
    const selectedTechnician = reportFilter.value;
    reportFilter.innerHTML = '<option value="">Todos os técnicos</option>' + state.technicians
        .map(technician => `<option value="${escapeHtml(technician.id)}">${escapeHtml(technician.name)}</option>`)
        .join('');
    if (state.technicians.some(item => item.id === selectedTechnician)) reportFilter.value = selectedTechnician;
}

// Agrupa materiais pelo nome e unidade, somando quantidades e serviços relacionados.
function updateMaterials() {
    const totals = new Map();
    state.services.forEach(service => {
        (Array.isArray(service.materials) ? service.materials : []).forEach(material => {
            const name = String(material.name || '').trim();
            const unit = String(material.unit || 'un');
            const key = `${name.toLocaleLowerCase('pt-BR')}|${unit}`;
            const current = totals.get(key) || { name, unit, quantity: 0, services: 0 };
            current.quantity += Number(material.quantity) || 0;
            current.services += 1;
            totals.set(key, current);
        });
    });

    const items = [...totals.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    document.querySelector('#materials-table').innerHTML = items.map(item => `<tr>
        <td><span class="cell-primary">${escapeHtml(item.name)}</span></td>
        <td>${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(item.quantity)}</td>
        <td>${escapeHtml(item.unit)}</td>
        <td>${item.services}</td>
    </tr>`).join('');
    document.querySelector('#materials-summary').textContent = `${items.length} ${items.length === 1 ? 'tipo de material' : 'tipos de material'}`;
    document.querySelector('#materials-empty').classList.toggle('visible', items.length === 0);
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

// Filtra serviços concluídos do mês e do técnico, soma materiais e enumera a fila.
function updateTechnicianReport() {
    const technicianId = document.querySelector('#report-technician-filter').value;
    const month = document.querySelector('#report-month-filter').value;
    const services = state.services
        .map((service, index) => ({ service, index }))
        .filter(({ service }) => service.status === 'Concluído')
        .filter(({ service }) => service.date && service.date.slice(0, 7) === month)
        .filter(({ service }) => !technicianId || service.technicianId === technicianId)
        .sort(compareQueueOrder);

    document.querySelector('#report-service-count').textContent = services.length;

    const materialTotals = new Map();
    services.forEach(({ service }) => {
        (Array.isArray(service.materials) ? service.materials : []).forEach(material => {
            const name = String(material.name || '').trim();
            if (!name) return;
            const unit = String(material.unit || 'un');
            const key = `${name.toLocaleLowerCase('pt-BR')}|${unit}`;
            const total = materialTotals.get(key) || { name, unit, quantity: 0 };
            total.quantity += Number(material.quantity) || 0;
            materialTotals.set(key, total);
        });
    });

    const materials = [...materialTotals.values()].sort((first, second) => first.name.localeCompare(second.name, 'pt-BR'));
    document.querySelector('#report-materials-table').innerHTML = materials.map(material => `<tr>
        <td><span class="cell-primary">${escapeHtml(material.name)}</span></td>
        <td>${formatQuantity(material.quantity)}</td>
        <td>${escapeHtml(material.unit)}</td>
    </tr>`).join('');
    document.querySelector('#report-materials-empty').classList.toggle('visible', materials.length === 0);

    document.querySelector('#report-service-queue').innerHTML = services.map(({ service }, index) => {
        const usedMaterials = (Array.isArray(service.materials) ? service.materials : [])
            .map(material => `${escapeHtml(material.name)}: ${formatQuantity(Number(material.quantity) || 0)} ${escapeHtml(material.unit || 'un')}`)
            .join(' · ');
        return `<tr>
            <td><span class="queue-order">${index + 1}</span></td>
            <td><span class="service-code">${escapeHtml(getServiceCode(service))}</span></td>
            <td><span class="cell-primary">${escapeHtml(service.client)}</span></td>
            <td>${formatDate(service.date)}</td>
            <td>${usedMaterials || '—'}</td>
        </tr>`;
    }).join('');
    document.querySelector('#report-queue-empty').classList.toggle('visible', services.length === 0);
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
    form.reset();
    form.elements.date.value = localDateValue(new Date());
    document.querySelector('#material-rows').replaceChildren();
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
}

// Valida o formulário do serviço, monta o objeto e persiste o novo cadastro.
function handleServiceSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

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

    const data = new FormData(form);
    const service = {
        id: newId(),
        code: nextServiceCode(),
        createdAt: new Date().toISOString(),
        client: String(data.get('client')).trim(),
        type: String(data.get('type')).trim(),
        technicianId: String(data.get('technicianId')),
        date: String(data.get('date')),
        status: String(data.get('status')),
        address: String(data.get('address')).trim(),
        materials
    };
    if (persist({ ...state, services: [service, ...state.services] })) {
        render();
        serviceDialog.close();
        showToast('Serviço registrado com sucesso.', true);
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
loadState();
render();

// Cada botão do menu mostra a tela indicada em seu atributo data-view.
document.querySelectorAll('.nav-link').forEach(button => {
    button.addEventListener('click', () => setView(button.dataset.view));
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
document.querySelector('#technician-form').addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const technician = {
        id: newId(),
        name: String(data.get('name')).trim(),
        phone: String(data.get('phone')).trim(),
        email: String(data.get('email')).trim()
    };
    if (persist({ ...state, technicians: [...state.technicians, technician] })) {
        form.reset();
        render();
        showToast('Técnico cadastrado com sucesso.', true);
    }
});

// Atualiza os resultados quando o texto de busca ou o filtro de status muda.
document.querySelector('#service-search').addEventListener('input', updateServicesTable);
document.querySelector('#service-status-filter').addEventListener('change', updateServicesTable);
document.querySelector('#report-technician-filter').addEventListener('change', updateTechnicianReport);
document.querySelector('#report-month-filter').addEventListener('input', updateTechnicianReport);

// Delegação de evento para excluir um serviço e seus materiais após confirmação.
document.querySelector('#services-table').addEventListener('click', event => {
    const button = event.target.closest('[data-delete-service]');
    if (!button) return;
    if (!window.confirm('Deseja excluir este serviço e seus materiais registrados?')) return;
    const services = state.services.filter(service => service.id !== button.dataset.deleteService);
    if (persist({ ...state, services })) {
        render();
        showToast('Serviço excluído.', true);
    }
});

// Permite excluir técnicos sem serviços associados, também após confirmação.
document.querySelector('#technician-list').addEventListener('click', event => {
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
