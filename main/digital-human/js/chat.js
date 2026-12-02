import { getConfig, loadConfig, saveConfig, saveConnectionUrls } from './config/manager.js?v=0205';
import { webSocketConnect } from './core/network/ota-connector.js?v=0205';

const STORAGE_KEY = 'xiaozhi_chat_conversations_v1';
const ACTIVE_KEY = 'xiaozhi_chat_active_v1';
const THEME_KEY = 'xiaozhi_chat_theme_v1';
const MAX_CONVERSATIONS = 30;
const MAX_MESSAGES = 100;
const RESPONSE_TIMEOUT = 120000;
const HELLO_TIMEOUT = 12000;
const MEMO_TIMEOUT = 15000;
const MEMO_MAX_LENGTH = 1000;
const MEMO_ERROR_MESSAGES = {
    list: '备忘录加载失败，请检查连接后重试',
    add: '新增备忘失败，请重试',
    delete: '删除备忘失败，请重试'
};

const QUICK_PROMPTS = {
    zhihu: ['每日知乎', '今天有哪些科技热榜？', '用一句话总结热榜前三'],
    general: ['你能做什么？', '帮我整理今日计划', '给我一个新点子']
};

const dom = {
    appShell: document.querySelector('.app-shell'),
    dashboardView: document.getElementById('dashboardView'),
    chatView: document.getElementById('chatView'),
    dashboardThemeBtn: document.getElementById('dashboardThemeBtn'),
    dashboardGreeting: document.getElementById('dashboardGreeting'),
    dashboardHeroStatus: document.getElementById('dashboardHeroStatus'),
    dashboardHeroMac: document.getElementById('dashboardHeroMac'),
    dashboardDeviceName: document.getElementById('dashboardDeviceName'),
    dashboardDeviceState: document.getElementById('dashboardDeviceState'),
    dashboardDeviceMac: document.getElementById('dashboardDeviceMac'),
    dashboardConversationCount: document.getElementById('dashboardConversationCount'),
    dashboardMessageCount: document.getElementById('dashboardMessageCount'),
    dashboardMode: document.getElementById('dashboardMode'),
    homeBtn: document.getElementById('homeBtn'),
    sidebar: document.getElementById('sidebar'),
    sidebarScrim: document.getElementById('sidebarScrim'),
    mobileMenuBtn: document.getElementById('mobileMenuBtn'),
    newChatBtn: document.getElementById('newChatBtn'),
    conversationSearch: document.getElementById('conversationSearch'),
    conversationList: document.getElementById('conversationList'),
    conversationCount: document.getElementById('conversationCount'),
    pageTitle: document.getElementById('pageTitle'),
    welcomeZhihu: document.getElementById('welcomeZhihu'),
    welcomeGeneral: document.getElementById('welcomeGeneral'),
    messageList: document.getElementById('messageList'),
    chatScroll: document.getElementById('chatScroll'),
    quickPrompts: document.getElementById('quickPrompts'),
    chatForm: document.getElementById('chatForm'),
    messageInput: document.getElementById('messageInput'),
    voiceBtn: document.getElementById('voiceBtn'),
    sendBtn: document.getElementById('sendBtn'),
    composerHint: document.getElementById('composerHint'),
    characterCount: document.getElementById('characterCount'),
    exportBtn: document.getElementById('exportBtn'),
    themeBtn: document.getElementById('themeBtn'),
    memoBtn: document.getElementById('memoBtn'),
    memoModal: document.getElementById('memoModal'),
    closeMemoBtn: document.getElementById('closeMemoBtn'),
    memoDeviceMac: document.getElementById('memoDeviceMac'),
    memoForm: document.getElementById('memoForm'),
    memoInput: document.getElementById('memoInput'),
    memoCharacterCount: document.getElementById('memoCharacterCount'),
    memoAddBtn: document.getElementById('memoAddBtn'),
    memoRefreshBtn: document.getElementById('memoRefreshBtn'),
    memoCount: document.getElementById('memoCount'),
    memoStatus: document.getElementById('memoStatus'),
    memoList: document.getElementById('memoList'),
    connectionButton: document.getElementById('connectionButton'),
    connectionStatus: document.getElementById('connectionStatus'),
    connectionAction: document.getElementById('connectionAction'),
    settingsBtn: document.getElementById('settingsBtn'),
    settingsModal: document.getElementById('settingsModal'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    settingsForm: document.getElementById('settingsForm'),
    connectSettingsBtn: document.getElementById('connectSettingsBtn'),
    otaUrl: document.getElementById('otaUrl'),
    toast: document.getElementById('toast')
};

let conversations = [];
let activeConversationId = null;
let socket = null;
let socketConversationId = null;
let helloReady = false;
let connectionState = 'offline';
let connectPromise = null;
let connectConversationId = null;
let helloWaiter = null;
let activeRequest = null;
let responseTimer = null;
let isBusy = false;
let toastTimer = null;
let conversationQuery = '';
let recognition = null;
let isListening = false;
let voiceBaseInput = '';
let speakingMessageId = null;
const memoPending = new Map();
let memoItems = [];
let memoListPromise = null;
let memoLoading = false;
let memoAdding = false;
let memoDeletingId = null;
let memoViewState = 'idle';
let memoErrorMessage = '';
let currentView = 'dashboard';
let modalReturnFocus = null;

function createId(prefix) {
    const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return `${prefix}-${id}`;
}

function getActiveConversation() {
    return conversations.find(item => item.id === activeConversationId) || null;
}

function restoreConversations() {
    try {
        const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
        if (Array.isArray(stored)) {
            conversations = stored
                .filter(item => item && typeof item.id === 'string' && Array.isArray(item.messages))
                .slice(0, MAX_CONVERSATIONS)
                .map(item => ({
                    id: item.id,
                    title: typeof item.title === 'string' ? item.title : '新会话',
                    mode: item.mode === 'general' ? 'general' : 'zhihu',
                    createdAt: Number(item.createdAt) || Date.now(),
                    updatedAt: Number(item.updatedAt) || Date.now(),
                    messages: item.messages.slice(-MAX_MESSAGES).map(message => ({
                        id: typeof message.id === 'string' ? message.id : createId('message'),
                        role: message.role === 'user' ? 'user' : 'assistant',
                        content: message.pending && !message.content
                            ? '上次回复在页面刷新时中断，请重新发送。'
                            : (typeof message.content === 'string' ? message.content : ''),
                        timestamp: Number(message.timestamp) || Date.now(),
                        pending: false,
                        error: Boolean(message.error) || Boolean(message.pending)
                    }))
                }));
        }
    } catch {
        conversations = [];
    }

    const savedActiveId = localStorage.getItem(ACTIVE_KEY);
    activeConversationId = conversations.some(item => item.id === savedActiveId)
        ? savedActiveId
        : conversations[0]?.id || null;

    if (!activeConversationId) {
        const now = Date.now();
        const conversation = {
            id: createId('conversation'),
            title: '新的知乎探索',
            mode: 'zhihu',
            createdAt: now,
            updatedAt: now,
            messages: []
        };
        conversations = [conversation];
        activeConversationId = conversation.id;
        persistConversations();
    }
}

function persistConversations() {
    conversations.sort((a, b) => b.updatedAt - a.updatedAt);
    conversations = conversations.slice(0, MAX_CONVERSATIONS);
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
        localStorage.setItem(ACTIVE_KEY, activeConversationId || '');
    } catch {
        showToast('浏览器存储空间不足，本次记录可能无法保存', true);
    }
}

function createConversation(mode = getActiveConversation()?.mode || 'zhihu') {
    const now = Date.now();
    const conversation = {
        id: createId('conversation'),
        title: mode === 'zhihu' ? '新的知乎探索' : '新的看山对话',
        mode,
        createdAt: now,
        updatedAt: now,
        messages: []
    };
    conversations.unshift(conversation);
    activeConversationId = conversation.id;
    conversationQuery = '';
    dom.conversationSearch.value = '';
    stopSpeaking();
    persistConversations();
    renderAll();
    closeSidebar();
    dom.messageInput.focus({ preventScroll: true });
}

function switchMode(mode) {
    const conversation = getActiveConversation();
    if (!conversation || conversation.mode === mode) {
        closeSidebar();
        return;
    }

    if (conversation.messages.length === 0 && !isBusy) {
        conversation.mode = mode;
        conversation.title = mode === 'zhihu' ? '新的知乎探索' : '新的看山对话';
        conversation.updatedAt = Date.now();
        persistConversations();
        renderAll();
    } else {
        createConversation(mode);
    }
    closeSidebar();
}

function selectConversation(id) {
    if (!conversations.some(item => item.id === id)) return;
    activeConversationId = id;
    localStorage.setItem(ACTIVE_KEY, id);
    stopSpeaking();
    renderAll();
    closeSidebar();
}

function deleteConversation(id) {
    if (activeRequest?.conversationId === id) {
        showToast('当前会话正在回复，完成后才能删除', true);
        return;
    }
    const conversation = conversations.find(item => item.id === id);
    if (!conversation || !window.confirm(`删除会话“${conversation.title}”？此操作无法撤销。`)) return;

    conversations = conversations.filter(item => item.id !== id);
    if (activeConversationId === id) {
        activeConversationId = conversations[0]?.id || null;
    }
    if (!activeConversationId) {
        createConversation(conversation.mode);
        return;
    }
    persistConversations();
    renderAll();
}

function renderConversationList() {
    dom.conversationList.replaceChildren();
    const query = conversationQuery.trim().toLocaleLowerCase('zh-CN');
    const visibleConversations = conversations.filter(conversation => {
        if (!query) return true;
        return conversation.title.toLocaleLowerCase('zh-CN').includes(query)
            || conversation.messages.some(message => message.content.toLocaleLowerCase('zh-CN').includes(query));
    });
    dom.conversationCount.textContent = query
        ? `${visibleConversations.length}/${conversations.length}`
        : String(conversations.length);

    if (visibleConversations.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-conversations';
        empty.textContent = '没有匹配的会话，试试其他关键词';
        dom.conversationList.append(empty);
        return;
    }

    visibleConversations.forEach(conversation => {
        const item = document.createElement('div');
        item.className = `conversation-item${conversation.id === activeConversationId ? ' active' : ''}`;

        const mainButton = document.createElement('button');
        mainButton.type = 'button';
        mainButton.className = 'conversation-main';
        mainButton.dataset.conversationId = conversation.id;
        mainButton.title = conversation.title;

        const icon = document.createElement('span');
        icon.className = 'conversation-mini-icon';
        icon.textContent = conversation.mode === 'zhihu' ? '知' : '聊';

        const copy = document.createElement('span');
        const title = document.createElement('span');
        title.className = 'conversation-title';
        title.textContent = conversation.title;
        const date = document.createElement('span');
        date.className = 'conversation-date';
        date.textContent = formatConversationDate(conversation.updatedAt);
        copy.append(title, date);
        mainButton.append(icon, copy);

        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'delete-conversation';
        deleteButton.dataset.deleteId = conversation.id;
        deleteButton.setAttribute('aria-label', `删除会话 ${conversation.title}`);
        deleteButton.title = '删除会话';
        deleteButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7h14M9 7V4h6v3M8 7l1 13h6l1-13M10.5 11v5M13.5 11v5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

        item.append(mainButton, deleteButton);
        dom.conversationList.append(item);
    });
}

function renderMode() {
    const mode = getActiveConversation()?.mode || 'zhihu';
    document.querySelectorAll('[data-mode]').forEach(button => {
        const active = button.dataset.mode === mode;
        button.classList.toggle('active', active);
        button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    dom.pageTitle.textContent = mode === 'zhihu' ? '每日知乎' : '看山对话';
    dom.messageInput.placeholder = mode === 'zhihu'
        ? '问问每日知乎，例如：今天有什么热门话题？'
        : '输入你想和小智聊的内容…';
    renderQuickPrompts(mode);
}

function renderQuickPrompts(mode) {
    dom.quickPrompts.replaceChildren();
    if ((getActiveConversation()?.messages.length || 0) === 0) return;

    QUICK_PROMPTS[mode].forEach(prompt => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quick-prompt';
        button.dataset.prompt = prompt;
        button.textContent = prompt;
        button.disabled = isBusy;
        dom.quickPrompts.append(button);
    });
}

function renderMessages({ keepScroll = false } = {}) {
    const conversation = getActiveConversation();
    if (!conversation) return;
    const hasMessages = conversation.messages.length > 0;
    const lastAssistantMessage = [...conversation.messages].reverse()
        .find(message => message.role === 'assistant' && !message.pending);
    dom.welcomeZhihu.hidden = hasMessages || conversation.mode !== 'zhihu';
    dom.welcomeGeneral.hidden = hasMessages || conversation.mode !== 'general';
    dom.messageList.hidden = !hasMessages;
    dom.messageList.replaceChildren();

    conversation.messages.forEach(message => {
        dom.messageList.append(createMessageElement(message, {
            canRegenerate: !isBusy && message.id === lastAssistantMessage?.id
        }));
    });

    if (!keepScroll && hasMessages) {
        requestAnimationFrame(() => {
            dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight;
        });
    }
}

function createMessageAction(label, icon, datasetName, messageId) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'message-action';
    button.dataset[datasetName] = messageId;
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = icon;
    return button;
}

function createMessageElement(message, { canRegenerate = false } = {}) {
    const article = document.createElement('article');
    article.className = `message ${message.role}${message.error ? ' error' : ''}`;
    article.dataset.messageId = message.id;

    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = message.role === 'assistant' ? '智' : '我';

    const content = document.createElement('div');
    content.className = 'message-content';
    const meta = document.createElement('div');
    meta.className = 'message-meta';
    const author = document.createElement('span');
    author.className = 'message-author';
    author.textContent = message.role === 'assistant' ? '看山台' : '我';
    const time = document.createElement('time');
    time.className = 'message-time';
    time.textContent = formatMessageTime(message.timestamp);
    meta.append(author, time);

    const body = document.createElement('div');
    body.className = 'message-body';
    if (message.pending && !message.content) {
        body.innerHTML = '<div class="typing-indicator" aria-label="小智正在思考"><i></i><i></i><i></i></div>';
    } else if (message.role === 'assistant') {
        body.innerHTML = renderMarkdown(message.content);
        if (message.pending) {
            const typing = document.createElement('div');
            typing.className = 'typing-indicator';
            typing.setAttribute('aria-label', '小智正在回复');
            typing.innerHTML = '<i></i><i></i><i></i>';
            body.append(typing);
        }
    } else {
        body.textContent = message.content;
    }

    content.append(meta, body);
    if (!message.pending && message.content.trim()) {
        const actions = document.createElement('div');
        actions.className = 'message-actions';
        actions.append(createMessageAction(
            '复制消息',
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="8" y="8" width="11" height="11" rx="2" stroke="currentColor" stroke-width="1.7"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" stroke="currentColor" stroke-width="1.7"/></svg>',
            'copyMessage',
            message.id
        ));
        if (message.role === 'assistant') {
            actions.append(createMessageAction(
                '朗读回复',
                '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 10v4h3l4 4V6L8 10H5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M15 9a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
                'speakMessage',
                message.id
            ));
        }
        if (canRegenerate) {
            actions.append(createMessageAction(
                '重新生成',
                '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.1 8a7 7 0 0 1 11.8-1L20 12M4 12l2.1 5a7 7 0 0 0 11.8-1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
                'regenerateMessage',
                message.id
            ));
        }
        content.append(actions);
    }
    article.append(avatar, content);
    return article;
}

function renderComposer() {
    dom.sendBtn.disabled = !isBusy && !dom.messageInput.value.trim();
    dom.sendBtn.classList.toggle('sending', isBusy);
    dom.sendBtn.setAttribute('aria-label', isBusy ? '停止回复' : '发送消息');
    dom.sendBtn.title = isBusy ? '停止当前回复' : '发送消息';
    dom.voiceBtn.disabled = isBusy;
    dom.voiceBtn.classList.toggle('listening', isListening);
    dom.voiceBtn.setAttribute('aria-label', isListening ? '停止语音输入' : '开始语音输入');
    dom.voiceBtn.title = isListening ? '停止语音输入' : '语音输入';
    dom.characterCount.textContent = `${dom.messageInput.value.length} / 4000`;
    dom.exportBtn.disabled = !getActiveConversation()?.messages.some(message => !message.pending && message.content.trim());
    dom.composerHint.textContent = isListening
        ? '正在聆听，请开始说话…'
        : isBusy
            ? '小智正在回复，点击右侧方块可停止'
            : connectionState === 'online'
                ? '已连接小智服务，可以开始对话'
                : '首次发送会自动连接小智服务';
    dom.quickPrompts.querySelectorAll('button').forEach(button => {
        button.disabled = isBusy;
    });
}

function renderDashboard() {
    const config = getConfig();
    const activeConversation = getActiveConversation();
    const hour = new Date().getHours();
    const greeting = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    const statusLabels = {
        offline: '设备待连接',
        connecting: '正在连接设备',
        online: '设备在线',
        error: '连接异常'
    };
    const statusLabel = statusLabels[connectionState] || statusLabels.offline;
    const deviceMac = config.deviceMac || '未设置';
    const deviceName = config.deviceName || '看山台';

    dom.dashboardGreeting.textContent = `${greeting}，院长吉`;
    dom.dashboardHeroStatus.textContent = statusLabel;
    dom.dashboardDeviceState.textContent = statusLabel;
    dom.dashboardHeroMac.textContent = deviceMac;
    dom.dashboardDeviceMac.textContent = deviceMac;
    dom.dashboardDeviceName.textContent = deviceName;
    dom.dashboardConversationCount.textContent = String(conversations.length);
    dom.dashboardMessageCount.textContent = String(conversations.reduce((total, item) => total + item.messages.length, 0));
    dom.dashboardMode.textContent = activeConversation?.mode === 'general' ? '看山对话' : '每日知乎';
    dom.dashboardView.dataset.connection = connectionState;
}

function showView(view, { focus = false } = {}) {
    currentView = view === 'chat' ? 'chat' : 'dashboard';
    dom.dashboardView.hidden = currentView !== 'dashboard';
    dom.chatView.hidden = currentView !== 'chat';
    document.title = currentView === 'dashboard' ? '看山台 · 我的看山' : '看山台 · 看山对话';

    if (currentView === 'dashboard') {
        closeSidebar();
        renderDashboard();
        if (focus) {
            requestAnimationFrame(() => {
                dom.dashboardView.querySelector('[data-dashboard-action="home"]').focus({ preventScroll: true });
            });
        }
        return;
    }

    renderAll();
    requestAnimationFrame(() => {
        autoSizeInput();
        dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight;
        if (focus) dom.messageInput.focus({ preventScroll: true });
    });
}

function openChat(mode = null) {
    if (mode) switchMode(mode);
    showView('chat', { focus: true });
}

function handleDashboardAction(action, trigger) {
    if (action === 'home') {
        renderDashboard();
    } else if (action === 'chat-general') {
        openChat('general');
    } else if (action === 'chat-zhihu') {
        openChat('zhihu');
    } else if (action === 'memos') {
        openMemos(trigger);
    } else if (action === 'settings') {
        openSettings(trigger);
    } else if (action === 'history') {
        openChat();
        requestAnimationFrame(() => {
            if (window.matchMedia('(max-width: 800px)').matches) {
                document.body.classList.add('sidebar-open');
                dom.mobileMenuBtn.setAttribute('aria-expanded', 'true');
            } else {
                dom.conversationSearch.focus();
            }
        });
    }
}

function renderAll() {
    renderConversationList();
    renderMode();
    renderMessages();
    renderComposer();
    renderDashboard();
}

function formatConversationDate(timestamp) {
    const date = new Date(timestamp);
    const now = new Date();
    if (date.toDateString() === now.toDateString()) {
        return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    }
    return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

function formatMessageTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
}

function createSafeLink(url, label = url) {
    if (!/^https?:\/\//i.test(url)) return label;
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
}

function formatInline(value) {
    const links = [];
    let text = escapeHtml(value);

    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_, label, url) => {
        const token = `@@XZLINK${links.length}@@`;
        links.push(createSafeLink(url, label));
        return token;
    });
    text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/https?:\/\/[^\s<]+/gi, url => {
        const trailing = url.match(/[),.!?，。！？；;]+$/)?.[0] || '';
        const cleanUrl = url.slice(0, url.length - trailing.length);
        return `${createSafeLink(cleanUrl)}${trailing}`;
    });
    text = text.replace(/@@XZLINK(\d+)@@/g, (_, index) => links[Number(index)] || '');
    return text;
}

function renderMarkdown(value) {
    const lines = String(value || '').replace(/\r\n?/g, '\n').split('\n');
    const output = [];
    let paragraph = [];
    let listType = null;
    let inCode = false;
    let codeLines = [];

    const flushParagraph = () => {
        if (!paragraph.length) return;
        output.push(`<p>${paragraph.map(formatInline).join('<br>')}</p>`);
        paragraph = [];
    };
    const closeList = () => {
        if (!listType) return;
        output.push(`</${listType}>`);
        listType = null;
    };

    lines.forEach(line => {
        if (/^```/.test(line.trim())) {
            flushParagraph();
            closeList();
            if (inCode) {
                output.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
                codeLines = [];
                inCode = false;
            } else {
                inCode = true;
            }
            return;
        }
        if (inCode) {
            codeLines.push(escapeHtml(line));
            return;
        }
        if (!line.trim()) {
            flushParagraph();
            closeList();
            return;
        }

        const heading = line.match(/^\s*(#{1,4})\s+(.+)$/);
        const listItem = line.match(/^\s*(?:([-+*])|(\d+)[.、)])\s+(.+)$/);
        const quote = line.match(/^\s*>\s?(.+)$/);
        if (heading) {
            flushParagraph();
            closeList();
            const level = heading[1].length <= 2 ? 3 : 4;
            output.push(`<h${level}>${formatInline(heading[2])}</h${level}>`);
        } else if (listItem) {
            flushParagraph();
            const nextListType = listItem[2] ? 'ol' : 'ul';
            if (listType !== nextListType) {
                closeList();
                output.push(`<${nextListType}>`);
                listType = nextListType;
            }
            output.push(`<li>${formatInline(listItem[3])}</li>`);
        } else if (quote) {
            flushParagraph();
            closeList();
            output.push(`<blockquote>${formatInline(quote[1])}</blockquote>`);
        } else {
            closeList();
            paragraph.push(line);
        }
    });

    if (inCode) output.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
    flushParagraph();
    closeList();
    return output.join('');
}

function setConnectionState(state, label) {
    connectionState = state;
    dom.connectionButton.classList.remove('connecting', 'online', 'error');
    if (state !== 'offline') dom.connectionButton.classList.add(state);

    const labels = {
        offline: ['未连接', '连接'],
        connecting: ['连接中', '请稍候'],
        online: ['已连接', '断开'],
        error: ['连接异常', '重试']
    };
    dom.connectionStatus.textContent = label || labels[state][0];
    dom.connectionAction.textContent = labels[state][1];
    dom.connectionButton.title = state === 'online' ? '点击断开小智服务' : '点击连接小智服务';
    renderDashboard();
    renderComposer();
}

function showToast(message, isError = false) {
    clearTimeout(toastTimer);
    dom.toast.textContent = message;
    dom.toast.classList.toggle('error', isError);
    dom.toast.hidden = false;
    toastTimer = setTimeout(() => {
        dom.toast.hidden = true;
    }, 3600);
}

function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    [dom.themeBtn, dom.dashboardThemeBtn].forEach(button => {
        button.setAttribute('aria-label', isDark ? '切换浅色模式' : '切换深色模式');
        button.setAttribute('aria-pressed', String(isDark));
        button.title = isDark ? '切换到浅色模式' : '切换到深色模式';
    });
}

function toggleTheme() {
    const theme = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
    applyTheme(theme);
    try {
        localStorage.setItem(THEME_KEY, theme);
    } catch {
        showToast('主题已切换，但浏览器未允许保存偏好', true);
    }
}

async function copyText(text) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
        } else {
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
            document.body.append(textarea);
            textarea.select();
            const copied = document.execCommand('copy');
            textarea.remove();
            if (!copied) throw new Error('copy failed');
        }
        showToast('消息已复制到剪贴板');
    } catch {
        showToast('复制失败，请手动选择文本复制', true);
    }
}

function getActiveMessage(messageId) {
    return getActiveConversation()?.messages.find(message => message.id === messageId) || null;
}

function updateSpeechButtons() {
    dom.messageList.querySelectorAll('[data-speak-message]').forEach(button => {
        const active = button.dataset.speakMessage === speakingMessageId;
        button.classList.toggle('active', active);
        button.setAttribute('aria-label', active ? '停止朗读' : '朗读回复');
        button.title = active ? '停止朗读' : '朗读回复';
    });
}

function stopSpeaking() {
    speakingMessageId = null;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    updateSpeechButtons();
}

function speakMessage(messageId) {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
        showToast('当前浏览器不支持朗读功能', true);
        return;
    }
    if (speakingMessageId === messageId) {
        stopSpeaking();
        return;
    }
    const message = getActiveMessage(messageId);
    if (!message?.content) return;

    stopSpeaking();
    const spokenText = message.content
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gi, '$1')
        .replace(/https?:\/\/\S+/gi, '，链接，')
        .replace(/[*_`#>]/g, '');
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.lang = 'zh-CN';
    utterance.rate = 1;
    speakingMessageId = messageId;
    utterance.onend = stopSpeaking;
    utterance.onerror = event => {
        stopSpeaking();
        if (event.error !== 'interrupted' && event.error !== 'canceled') {
            showToast('朗读失败，请检查浏览器语音服务', true);
        }
    };
    updateSpeechButtons();
    window.speechSynthesis.speak(utterance);
}

function exportActiveConversation() {
    const conversation = getActiveConversation();
    const messages = conversation?.messages.filter(message => !message.pending && message.content.trim()) || [];
    if (!conversation || messages.length === 0) {
        showToast('当前还没有可导出的对话');
        return;
    }

    const lines = [
        `# ${conversation.title}`,
        '',
        `> 模式：${conversation.mode === 'zhihu' ? '每日知乎' : '看山对话'}`,
        `> 导出时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
        ''
    ];
    messages.forEach(message => {
        const time = new Date(message.timestamp).toLocaleString('zh-CN', { hour12: false });
        lines.push(`## ${message.role === 'user' ? '我' : '看山台'} · ${time}`, '', message.content, '');
    });

    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeTitle = conversation.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 50) || '小智会话';
    link.href = url;
    link.download = `${safeTitle}.md`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('会话已导出为 Markdown');
}

function stopActiveResponse() {
    if (!activeRequest) return;
    const request = activeRequest;
    if (request.socket?.readyState === WebSocket.OPEN) {
        try {
            request.socket.send(JSON.stringify({ type: 'abort', reason: 'user_cancelled' }));
        } catch {
            // 本地仍会结束等待，后续服务端消息将被忽略。
        }
    }

    const message = findRequestMessage(request);
    if (message && !message.content.trim()) {
        const conversation = conversations.find(item => item.id === request.conversationId);
        if (conversation) {
            conversation.messages = conversation.messages.filter(item => item.id !== message.id);
        }
    } else if (message) {
        message.pending = false;
    }
    clearResponseTimer();
    activeRequest = null;
    isBusy = false;
    persistConversations();
    renderAll();
    showToast('已停止本次回复');
}

function regenerateResponse(messageId) {
    if (isBusy) {
        showToast('请先停止当前回复');
        return;
    }
    const conversation = getActiveConversation();
    const index = conversation?.messages.findIndex(message => message.id === messageId) ?? -1;
    if (!conversation || index < 1 || index !== conversation.messages.length - 1) return;
    const userMessage = conversation.messages[index - 1];
    if (userMessage.role !== 'user') return;

    const prompt = userMessage.content;
    stopSpeaking();
    conversation.messages.splice(index - 1, 2);
    conversation.updatedAt = Date.now();
    persistConversations();
    renderAll();
    sendMessage(prompt);
}

function toggleVoiceInput() {
    if (isBusy) return;
    if (isListening && recognition) {
        recognition.stop();
        return;
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
        showToast('当前浏览器不支持语音输入，请使用最新版 Chrome 或 Edge', true);
        return;
    }

    stopSpeaking();
    recognition = new Recognition();
    recognition.lang = 'zh-CN';
    recognition.interimResults = true;
    recognition.continuous = false;
    voiceBaseInput = dom.messageInput.value.trimEnd();

    recognition.onstart = () => {
        isListening = true;
        dom.messageInput.placeholder = '正在聆听，请开始说话…';
        renderComposer();
    };
    recognition.onresult = event => {
        const transcript = Array.from(event.results).map(result => result[0].transcript).join('');
        const prefix = voiceBaseInput ? `${voiceBaseInput} ` : '';
        dom.messageInput.value = `${prefix}${transcript}`.slice(0, 4000);
        autoSizeInput();
        renderComposer();
    };
    recognition.onerror = event => {
        const messages = {
            'not-allowed': '麦克风权限未开启，请在浏览器中允许访问',
            'audio-capture': '未检测到可用麦克风',
            'no-speech': '没有听清，请靠近麦克风后再试一次',
            network: '语音识别服务连接失败，请检查网络'
        };
        if (event.error !== 'aborted') showToast(messages[event.error] || '语音识别失败，请重试', true);
    };
    recognition.onend = () => {
        isListening = false;
        recognition = null;
        voiceBaseInput = '';
        renderMode();
        renderComposer();
        dom.messageInput.focus({ preventScroll: true });
    };

    try {
        isListening = true;
        recognition.start();
        renderComposer();
    } catch {
        isListening = false;
        recognition = null;
        renderComposer();
        showToast('无法启动语音输入，请稍后重试', true);
    }
}

function updateMemoControls() {
    const content = dom.memoInput.value;
    const deleting = memoDeletingId !== null;
    dom.memoCharacterCount.textContent = `${content.length} / ${MEMO_MAX_LENGTH}`;
    dom.memoAddBtn.textContent = memoAdding ? '新增中…' : '新增备忘';
    dom.memoAddBtn.disabled = memoAdding || deleting || memoLoading || !content.trim() || content.length > MEMO_MAX_LENGTH;
    dom.memoInput.disabled = memoAdding;
    dom.memoRefreshBtn.disabled = memoLoading || memoAdding || deleting;
    dom.memoList.querySelectorAll('[data-memo-delete]').forEach(button => {
        button.disabled = memoLoading || memoAdding || deleting;
    });
}

function formatMemoTime(value) {
    const numeric = typeof value === 'number'
        ? value
        : (typeof value === 'string' && /^\d{10,13}$/.test(value) ? Number(value) : NaN);
    const date = Number.isFinite(numeric)
        ? new Date(numeric < 1e12 ? numeric * 1000 : numeric)
        : new Date(value);
    return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { hour12: false });
}

function renderMemos() {
    const statusMessages = {
        idle: '点击刷新加载备忘录',
        loading: '正在加载备忘录…',
        empty: '暂无备忘，写下第一条吧。',
        error: memoErrorMessage || MEMO_ERROR_MESSAGES.list
    };
    const status = statusMessages[memoViewState] || '';
    dom.memoStatus.textContent = status;
    dom.memoStatus.className = `memo-status${memoViewState === 'loading' || memoViewState === 'error' ? ` ${memoViewState}` : ''}`;
    dom.memoStatus.hidden = !status;
    dom.memoCount.textContent = String(memoItems.length);
    dom.memoList.setAttribute('aria-busy', String(memoLoading));
    dom.memoRefreshBtn.classList.toggle('loading', memoLoading);
    dom.memoList.replaceChildren();

    if (memoViewState === 'ready') {
        memoItems.forEach(item => {
            const article = document.createElement('article');
            article.className = 'memo-item';

            const content = document.createElement('p');
            content.className = 'memo-item-content';
            content.textContent = item.content;

            const footer = document.createElement('footer');
            footer.className = 'memo-item-footer';
            const time = document.createElement('time');
            time.className = 'memo-item-time';
            time.textContent = formatMemoTime(item.createdAt);

            const deleteButton = document.createElement('button');
            deleteButton.type = 'button';
            deleteButton.className = 'memo-delete';
            deleteButton.dataset.memoDelete = String(item.id);
            deleteButton.setAttribute('aria-label', `删除备忘：${item.content.slice(0, 24)}`);
            deleteButton.title = '删除备忘';
            deleteButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7h14M9 7V4h6v3M8 7l1 13h6l1-13M10.5 11v5M13.5 11v5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

            footer.append(time, deleteButton);
            article.append(content, footer);
            dom.memoList.append(article);
        });
    }
    updateMemoControls();
}

function openMemos(trigger) {
    closeSidebar();
    modalReturnFocus = trigger || document.activeElement;
    dom.memoDeviceMac.textContent = getConfig().deviceMac || '未设置';
    dom.memoModal.hidden = false;
    dom.appShell.inert = true;
    updateMemoControls();
    requestAnimationFrame(() => {
        (dom.memoInput.disabled ? dom.closeMemoBtn : dom.memoInput).focus();
    });
    refreshMemoList();
}

function closeMemos() {
    const returnFocus = modalReturnFocus;
    modalReturnFocus = null;
    dom.memoModal.hidden = true;
    dom.appShell.inert = false;
    if (returnFocus?.isConnected && !returnFocus.closest('[hidden]')) returnFocus.focus();
    else (currentView === 'chat' ? dom.memoBtn : dom.dashboardThemeBtn).focus();
}

async function refreshMemoList({ notify = true } = {}) {
    if (memoListPromise) return memoListPromise;

    memoLoading = true;
    memoItems = [];
    memoViewState = 'loading';
    memoErrorMessage = '';
    renderMemos();

    const promise = (async () => {
        try {
            const response = await requestMemo('list');
            if (!Array.isArray(response.items)) throw new Error('备忘录响应格式不正确，请重试');
            memoItems = response.items
                .filter(item => item && (typeof item.id === 'string' || typeof item.id === 'number') && typeof item.content === 'string')
                .map(item => ({ id: item.id, content: item.content, createdAt: item.created_at }));
            memoViewState = memoItems.length ? 'ready' : 'empty';
        } catch (error) {
            memoItems = [];
            memoViewState = 'error';
            memoErrorMessage = error?.message || MEMO_ERROR_MESSAGES.list;
            if (notify) showToast(memoErrorMessage, true);
        } finally {
            memoLoading = false;
            renderMemos();
        }
    })();
    memoListPromise = promise;
    try {
        await promise;
    } finally {
        if (memoListPromise === promise) memoListPromise = null;
    }
}

async function addMemo() {
    if (memoAdding || memoDeletingId !== null || memoLoading) return;
    const content = dom.memoInput.value.trim();
    if (!content) {
        showToast('请输入备忘内容', true);
        return;
    }
    if (dom.memoInput.value.length > MEMO_MAX_LENGTH) {
        showToast('备忘内容不能超过 1000 字', true);
        return;
    }

    memoAdding = true;
    updateMemoControls();
    let added = false;
    try {
        await requestMemo('add', { content });
        added = true;
        dom.memoInput.value = '';
        showToast('备忘已新增');
    } catch (error) {
        showToast(error?.message || MEMO_ERROR_MESSAGES.add, true);
    } finally {
        memoAdding = false;
        updateMemoControls();
    }
    if (added) await refreshMemoList({ notify: false });
}

async function deleteMemo(id) {
    if (memoAdding || memoDeletingId !== null || memoLoading) return;
    const item = memoItems.find(memo => String(memo.id) === id);
    if (!item || !window.confirm('删除这条备忘？此操作无法撤销。')) return;

    memoDeletingId = id;
    updateMemoControls();
    let deleted = false;
    try {
        await requestMemo('delete', { memo_id: item.id });
        deleted = true;
        showToast('备忘已删除');
    } catch (error) {
        showToast(error?.message || MEMO_ERROR_MESSAGES.delete, true);
    } finally {
        memoDeletingId = null;
        updateMemoControls();
    }
    if (deleted) await refreshMemoList({ notify: false });
}

function openSettings(trigger) {
    modalReturnFocus = trigger || document.activeElement;
    dom.settingsModal.hidden = false;
    dom.appShell.inert = true;
    requestAnimationFrame(() => dom.otaUrl.focus());
}

function closeSettings() {
    const returnFocus = modalReturnFocus;
    modalReturnFocus = null;
    dom.settingsModal.hidden = true;
    dom.appShell.inert = false;
    if (returnFocus?.isConnected && !returnFocus.closest('[hidden]')) returnFocus.focus();
    else (currentView === 'chat' ? dom.settingsBtn : dom.dashboardThemeBtn).focus();
}

function closeSidebar() {
    document.body.classList.remove('sidebar-open');
    dom.mobileMenuBtn.setAttribute('aria-expanded', 'false');
}

function clearResponseTimer() {
    clearTimeout(responseTimer);
    responseTimer = null;
}

function settleHello(error) {
    if (!helloWaiter) return;
    const waiter = helloWaiter;
    helloWaiter = null;
    clearTimeout(waiter.timer);
    if (error) waiter.reject(error);
    else waiter.resolve();
}

function closeSocket() {
    const currentSocket = socket;
    rejectMemoRequests(currentSocket, new Error('连接已断开，备忘录请求未完成'));
    socket = null;
    socketConversationId = null;
    helloReady = false;
    if (currentSocket && currentSocket.readyState < WebSocket.CLOSING) {
        currentSocket.close(1000, 'client reconnect');
    }
}

function disconnect({ notify = false } = {}) {
    closeSocket();
    settleHello(new Error('连接已取消'));
    if (activeRequest) finishRequestWithError('连接已断开，本次回复可能不完整。', false);
    setConnectionState('offline');
    if (notify) showToast('已断开小智服务');
}

async function openConnection(conversationId) {
    saveConfig();
    saveConnectionUrls();
    setConnectionState('connecting');

    const config = getConfig();
    const otaUrl = dom.otaUrl.value.trim();
    if (!otaUrl) throw new Error('请先在连接设置中填写 OTA 地址');

    let nextSocket;
    try {
        nextSocket = await webSocketConnect(otaUrl, config);
    } catch {
        nextSocket = null;
    }
    if (!nextSocket) {
        setConnectionState('error');
        throw new Error('无法获取小智连接，请检查 OTA 地址、manager-api 和设备绑定');
    }

    socket = nextSocket;
    socketConversationId = conversationId;
    helloReady = false;

    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            if (helloWaiter?.socket === nextSocket) {
                setConnectionState('error');
                settleHello(new Error('等待小智握手响应超时，请检查 xiaozhi-server'));
                nextSocket.close();
            }
        }, HELLO_TIMEOUT);
        helloWaiter = { socket: nextSocket, resolve, reject, timer };

        nextSocket.onopen = () => {
            try {
                nextSocket.send(JSON.stringify({
                    type: 'hello',
                    device_id: config.deviceId,
                    device_name: config.deviceName,
                    device_mac: config.deviceMac,
                    token: config.token,
                    features: { mcp: false, emoji: config.emojiEnabled }
                }));
            } catch {
                settleHello(new Error('无法发送小智握手消息'));
            }
        };

        nextSocket.onmessage = event => {
            if (typeof event.data !== 'string') return;
            let message;
            try {
                message = JSON.parse(event.data);
            } catch {
                return;
            }
            handleServerMessage(message, nextSocket);
        };

        nextSocket.onerror = () => {
            if (socket === nextSocket) setConnectionState('error');
            if (helloWaiter?.socket === nextSocket) {
                settleHello(new Error('WebSocket 连接失败，请检查 xiaozhi-server'));
            }
        };

        nextSocket.onclose = () => {
            rejectMemoRequests(nextSocket, new Error('连接中断，备忘录请求未完成'));
            if (helloWaiter?.socket === nextSocket) {
                settleHello(new Error('小智服务在握手前关闭了连接'));
            }
            if (socket === nextSocket) {
                socket = null;
                socketConversationId = null;
                helloReady = false;
                setConnectionState(connectionState === 'error' ? 'error' : 'offline');
            }
            if (activeRequest?.socket === nextSocket) {
                finishRequestWithError('连接中断，本次回复可能不完整。');
            }
        };
    });
}

async function ensureConnection(conversationId) {
    if (socket?.readyState === WebSocket.OPEN && helloReady && socketConversationId === conversationId) return;
    if (connectPromise) {
        if (connectConversationId === conversationId) return connectPromise;
        throw new Error('另一项连接正在进行，请稍候');
    }

    closeSocket();
    connectConversationId = conversationId;
    const promise = openConnection(conversationId);
    connectPromise = promise;
    try {
        await promise;
    } finally {
        if (connectPromise === promise) {
            connectPromise = null;
            connectConversationId = null;
        }
    }
}

async function requestMemo(action, payload = {}) {
    await ensureConnection(activeConversationId);
    const sourceSocket = socket;
    if (!sourceSocket || sourceSocket.readyState !== WebSocket.OPEN || !helloReady) {
        throw new Error('小智连接尚未就绪，请重试');
    }

    const requestId = createId('memo');
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            if (!memoPending.has(requestId)) return;
            memoPending.delete(requestId);
            reject(new Error('备忘录请求超时，请重试'));
        }, MEMO_TIMEOUT);
        memoPending.set(requestId, { socket: sourceSocket, action, timer, resolve, reject });

        try {
            sourceSocket.send(JSON.stringify({ type: 'memo', action, request_id: requestId, ...payload }));
        } catch {
            clearTimeout(timer);
            memoPending.delete(requestId);
            reject(new Error('备忘录消息发送失败，请重试'));
        }
    });
}

function handleMemoMessage(message, sourceSocket) {
    const requestId = typeof message.request_id === 'string' ? message.request_id : '';
    const pending = memoPending.get(requestId);
    if (!pending || pending.socket !== sourceSocket || pending.action !== message.action) return;

    memoPending.delete(requestId);
    clearTimeout(pending.timer);
    if (message.ok === true) {
        pending.resolve(message);
    } else {
        const serverError = typeof message.error === 'string' && message.error.length <= 200
            ? message.error
            : '';
        pending.reject(new Error(serverError || MEMO_ERROR_MESSAGES[pending.action]));
    }
}

function rejectMemoRequests(sourceSocket, error) {
    if (!sourceSocket) return;
    for (const [requestId, pending] of memoPending) {
        if (pending.socket !== sourceSocket) continue;
        memoPending.delete(requestId);
        clearTimeout(pending.timer);
        pending.reject(error);
    }
}

function handleServerMessage(message, sourceSocket) {
    if (sourceSocket !== socket) return;

    if (message.type === 'memo') {
        handleMemoMessage(message, sourceSocket);
        return;
    }

    if (message.type === 'hello' && message.session_id) {
        helloReady = true;
        setConnectionState('online');
        settleHello(null);
        return;
    }

    if (message.type === 'stt' && message.text && /绑定|bind/i.test(message.text) && helloWaiter?.socket === sourceSocket) {
        setConnectionState('error');
        settleHello(new Error(String(message.text)));
        return;
    }

    if (message.type === 'error') {
        const errorText = message.message || message.text || '小智服务返回了错误';
        if (helloWaiter?.socket === sourceSocket) {
            setConnectionState('error');
            settleHello(new Error(errorText));
        } else if (activeRequest?.socket === sourceSocket) {
            finishRequestWithError(errorText);
        } else {
            showToast(errorText, true);
        }
        return;
    }

    if (message.type !== 'tts') return;
    if (message.state === 'sentence_start' && message.text) {
        appendAssistantText(String(message.text), sourceSocket);
    } else if (message.state === 'stop') {
        finishRequest(sourceSocket);
    }
}

function findRequestMessage(request = activeRequest) {
    if (!request) return null;
    const conversation = conversations.find(item => item.id === request.conversationId);
    return conversation?.messages.find(message => message.id === request.messageId) || null;
}

function appendAssistantText(text, sourceSocket) {
    if (!activeRequest || activeRequest.socket !== sourceSocket) return;
    const message = findRequestMessage();
    if (!message) return;
    message.content += `${message.content ? '\n' : ''}${text.trim()}`;
    message.pending = true;
    persistConversations();
    if (activeConversationId === activeRequest.conversationId) renderMessages();
}

function resetResponseTimeout() {
    clearResponseTimer();
    responseTimer = setTimeout(() => {
        if (activeRequest) finishRequestWithError('等待回复超时，请重新发送。');
    }, RESPONSE_TIMEOUT);
}

function finishRequest(sourceSocket) {
    if (!activeRequest || activeRequest.socket !== sourceSocket) return;
    const message = findRequestMessage();
    if (message) {
        if (!message.content.trim()) {
            message.content = '小智这次没有返回文本，请再试一次。';
            message.error = true;
        }
        message.pending = false;
    }
    clearResponseTimer();
    activeRequest = null;
    isBusy = false;
    persistConversations();
    renderAll();
}

function finishRequestWithError(errorText, notify = true) {
    const message = findRequestMessage();
    if (message) {
        if (message.content.trim()) {
            message.content += `\n\n（${errorText}）`;
        } else {
            message.content = errorText;
        }
        message.pending = false;
        message.error = true;
    }
    clearResponseTimer();
    activeRequest = null;
    isBusy = false;
    persistConversations();
    renderAll();
    if (notify) showToast(errorText, true);
}

async function sendMessage(requestedText = null) {
    const fromInput = requestedText === null;
    const text = String(fromInput ? dom.messageInput.value : requestedText).trim();
    if (!text) return;
    if (isBusy) {
        showToast('请等待小智完成当前回复');
        return;
    }
    if (isListening && recognition) recognition.abort();
    stopSpeaking();

    const conversation = getActiveConversation();
    if (!conversation) return;

    const now = Date.now();
    const userMessage = {
        id: createId('message'), role: 'user', content: text, timestamp: now, pending: false, error: false
    };
    const assistantMessage = {
        id: createId('message'), role: 'assistant', content: '', timestamp: now, pending: true, error: false
    };
    conversation.messages.push(userMessage, assistantMessage);
    conversation.messages = conversation.messages.slice(-MAX_MESSAGES);
    if (conversation.messages.filter(message => message.role === 'user').length === 1) {
        conversation.title = text.length > 22 ? `${text.slice(0, 22)}…` : text;
    }
    conversation.updatedAt = now;
    const request = {
        conversationId: conversation.id,
        messageId: assistantMessage.id,
        socket: null
    };
    activeRequest = request;
    isBusy = true;

    if (fromInput) {
        dom.messageInput.value = '';
        autoSizeInput();
    }
    persistConversations();
    renderAll();
    resetResponseTimeout();

    try {
        await ensureConnection(conversation.id);
        if (activeRequest !== request) return;
        if (!socket || socket.readyState !== WebSocket.OPEN || !helloReady) {
            throw new Error('小智连接尚未就绪，请重试');
        }
        request.socket = socket;
        socket.send(JSON.stringify({ type: 'listen', state: 'detect', text }));
    } catch (error) {
        if (activeRequest === request) {
            finishRequestWithError(error?.message || '发送失败，请检查小智服务');
        }
    }
}

function autoSizeInput() {
    dom.messageInput.style.height = 'auto';
    dom.messageInput.style.height = `${Math.min(dom.messageInput.scrollHeight, 128)}px`;
}

function bindEvents() {
    dom.homeBtn.addEventListener('click', () => showView('dashboard', { focus: true }));
    dom.dashboardThemeBtn.addEventListener('click', toggleTheme);
    dom.dashboardView.addEventListener('click', event => {
        const actionButton = event.target.closest('[data-dashboard-action]');
        if (actionButton) handleDashboardAction(actionButton.dataset.dashboardAction, actionButton);
    });
    dom.newChatBtn.addEventListener('click', () => createConversation());
    dom.conversationSearch.addEventListener('input', () => {
        conversationQuery = dom.conversationSearch.value;
        renderConversationList();
    });
    dom.exportBtn.addEventListener('click', exportActiveConversation);
    dom.themeBtn.addEventListener('click', toggleTheme);
    dom.voiceBtn.addEventListener('click', toggleVoiceInput);
    document.querySelectorAll('.mode-button').forEach(button => {
        button.addEventListener('click', () => switchMode(button.dataset.mode));
    });

    dom.conversationList.addEventListener('click', event => {
        const deleteButton = event.target.closest('[data-delete-id]');
        if (deleteButton) {
            deleteConversation(deleteButton.dataset.deleteId);
            return;
        }
        const conversationButton = event.target.closest('[data-conversation-id]');
        if (conversationButton) selectConversation(conversationButton.dataset.conversationId);
    });

    dom.messageList.addEventListener('click', event => {
        const copyButton = event.target.closest('[data-copy-message]');
        const speakButton = event.target.closest('[data-speak-message]');
        const regenerateButton = event.target.closest('[data-regenerate-message]');
        if (copyButton) {
            const message = getActiveMessage(copyButton.dataset.copyMessage);
            if (message) copyText(message.content);
        } else if (speakButton) {
            speakMessage(speakButton.dataset.speakMessage);
        } else if (regenerateButton) {
            regenerateResponse(regenerateButton.dataset.regenerateMessage);
        }
    });

    document.addEventListener('click', event => {
        const promptButton = event.target.closest('[data-prompt]');
        if (!promptButton) return;
        if (dom.dashboardView.contains(promptButton)) openChat('zhihu');
        sendMessage(promptButton.dataset.prompt);
    });

    dom.chatForm.addEventListener('submit', event => {
        event.preventDefault();
        if (isBusy) stopActiveResponse();
        else sendMessage();
    });
    dom.messageInput.addEventListener('input', () => {
        autoSizeInput();
        renderComposer();
    });
    dom.messageInput.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            sendMessage();
        }
    });

    dom.mobileMenuBtn.setAttribute('aria-expanded', 'false');
    dom.mobileMenuBtn.addEventListener('click', () => {
        document.body.classList.add('sidebar-open');
        dom.mobileMenuBtn.setAttribute('aria-expanded', 'true');
    });
    dom.sidebarScrim.addEventListener('click', closeSidebar);
    dom.memoBtn.addEventListener('click', () => openMemos(dom.memoBtn));
    dom.closeMemoBtn.addEventListener('click', closeMemos);
    dom.memoModal.addEventListener('click', event => {
        if (event.target === dom.memoModal) closeMemos();
    });
    dom.memoForm.addEventListener('submit', event => {
        event.preventDefault();
        addMemo();
    });
    dom.memoInput.addEventListener('input', updateMemoControls);
    dom.memoRefreshBtn.addEventListener('click', () => refreshMemoList());
    dom.memoList.addEventListener('click', event => {
        const deleteButton = event.target.closest('[data-memo-delete]');
        if (deleteButton) deleteMemo(deleteButton.dataset.memoDelete);
    });
    dom.settingsBtn.addEventListener('click', () => openSettings(dom.settingsBtn));
    dom.closeSettingsBtn.addEventListener('click', closeSettings);
    dom.settingsModal.addEventListener('click', event => {
        if (event.target === dom.settingsModal) closeSettings();
    });
    dom.settingsForm.addEventListener('submit', event => {
        event.preventDefault();
        saveConfig();
        saveConnectionUrls();
        renderDashboard();
        closeSettings();
        showToast('连接设置已保存');
    });

    dom.connectSettingsBtn.addEventListener('click', async () => {
        if (isBusy) {
            showToast('请等待当前回复完成后再切换连接', true);
            return;
        }
        saveConfig();
        saveConnectionUrls();
        renderDashboard();
        closeSettings();
        closeSocket();
        try {
            await ensureConnection(activeConversationId);
            showToast('小智服务连接成功');
        } catch (error) {
            showToast(error.message, true);
        }
    });

    dom.connectionButton.addEventListener('click', async () => {
        if (isBusy) {
            showToast('小智正在回复，请稍候');
            return;
        }
        if (connectionState === 'connecting') return;
        if (socket && helloReady && socketConversationId === activeConversationId) {
            disconnect({ notify: true });
            return;
        }
        closeSocket();
        try {
            await ensureConnection(activeConversationId);
            showToast('小智服务连接成功');
        } catch (error) {
            showToast(error.message, true);
        }
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            if (!dom.memoModal.hidden) closeMemos();
            else if (!dom.settingsModal.hidden) closeSettings();
            closeSidebar();
        }
        const tagName = event.target.tagName;
        const isEditing = tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || event.target.isContentEditable;
        if (currentView === 'chat' && !isEditing && !event.altKey && !event.ctrlKey && !event.metaKey && dom.settingsModal.hidden && dom.memoModal.hidden) {
            if (event.key.toLowerCase() === 'n') {
                event.preventDefault();
                createConversation();
            } else if (event.key === '/') {
                event.preventDefault();
                if (window.matchMedia('(max-width: 800px)').matches) {
                    document.body.classList.add('sidebar-open');
                    dom.mobileMenuBtn.setAttribute('aria-expanded', 'true');
                }
                dom.conversationSearch.focus();
            }
        }
    });

    window.addEventListener('beforeunload', () => {
        if (recognition) recognition.abort();
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
        if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, 'page unload');
    });
}

const savedTheme = localStorage.getItem(THEME_KEY);
applyTheme(savedTheme || 'light');
loadConfig();
restoreConversations();
bindEvents();
renderAll();
setConnectionState('offline');
showView('dashboard');
