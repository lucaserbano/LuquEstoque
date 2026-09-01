        let meds = JSON.parse(localStorage.getItem('luque_meds_data')) || [];
        let editingId = null;
        let myChart = null;

        // --- INICIALIZAÇÃO ---
        function init() {
            const now = new Date().getTime();
            const lastCheck = localStorage.getItem('luque_lastCheck');

            if (lastCheck) {
                const oneDay = 1000 * 60 * 60 * 24;
                const diffMs = now - parseInt(lastCheck);
                const diffDays = Math.floor(diffMs / oneDay);

                if (diffDays >= 1) {
                    let updated = false;
                    meds.forEach(med => {
                        if(med.stock > 0) {
                            const reduction = diffDays * med.dose;
                            const oldStock = med.stock;
                            med.stock = Math.max(0, med.stock - reduction);

                            // Log automático
                            logAction(med, 'Auto-Consumo', -reduction);
                            updated = true;
                        }
                    });

                    if(updated) {
                        alert(`Estoque atualizado! Passaram-se ${diffDays} dias.`);
                        localStorage.setItem('luque_lastCheck', now);
                        saveData();
                    }
                }
            } else {
                localStorage.setItem('luque_lastCheck', now);
            }
            renderList();
        }

        function saveData() {
            // Ordenação Automática: Menor estoque primeiro
            meds.sort((a, b) => a.stock - b.stock);

            localStorage.setItem('luque_meds_data', JSON.stringify(meds));
            renderList();
        }

        // Sistema de Log
        function logAction(med, action, change) {
            if(!med.history) med.history = [];
            const date = new Date().toLocaleDateString('pt-BR');
            // Adiciona no começo do array
            med.history.unshift({ date, action, change, final: med.stock });
            // Limita a 20 entradas para não pesar
            if(med.history.length > 20) med.history.pop();
        }

        // --- VISUAL ---
        function calculateInfo(stock, dose) {
            if (dose <= 0) return { dateStr: "---", daysLeft: 999 };
            const daysLeft = Math.floor(stock / dose);
            const endDate = new Date();
            endDate.setDate(endDate.getDate() + daysLeft);
            return {
                dateStr: endDate.toLocaleDateString('pt-BR', {day:'2-digit', month:'2-digit'}),
                fullDate: endDate.toISOString().split('T')[0].replace(/-/g, ''), // Formato YYYYMMDD
                daysLeft: daysLeft
            };
        }

        function renderList() {
            const list = document.getElementById('medList');
            list.innerHTML = '';

            // Dados para o gráfico
            const labels = [];
            const dataPoints = [];
            const bgColors = [];

            meds.forEach((med, index) => {
                const info = calculateInfo(med.stock, med.dose);

                // Cores
                let statusClass = 'status-ok'; 
                let colorCode = 'var(--neon-green)';
                let tag = '';

                if (info.daysLeft < 7) { 
                    statusClass = 'status-danger'; 
                    colorCode = 'var(--danger)'; 
                    tag = '<div class="tag-danger">🔴 Acabando</div>';
                } else if (info.daysLeft < 20) { 
                    statusClass = 'status-warning'; 
                    colorCode = 'var(--warning)'; 
                }

                // Populando gráfico
                labels.push(med.name);
                dataPoints.push(med.stock);
                bgColors.push(info.daysLeft < 7 ? '#ff2a2a' : (info.daysLeft < 20 ? '#ffcc00' : '#0aff0a'));

                const li = document.createElement('li');
                li.className = `med-card ${statusClass}`;
                li.innerHTML = `
                    <div class="med-header">
                        <div>
                            <div class="med-name">${med.name}</div>
                            ${tag}
                        </div>
                        <div>
                            <div class="med-qty" style="color:${colorCode}">${parseFloat(med.stock).toFixed(1).replace('.0','')}</div>
                            <span class="med-unit">unidades</span>
                        </div>
                    </div>

                    <div class="med-details">
                        <span>Fim estimado: <strong style="color:white">${info.dateStr}</strong></span>
                        <span>(${info.daysLeft} dias)</span>
                    </div>

                    <div class="actions">
                        <button class="btn-action btn-full" onclick="correction(${index}, 1)" style="color:var(--neon-blue); border-color:var(--neon-blue)">
                            ⚠️ Esqueci (+1 dia)
                        </button>
                        <button class="btn-action btn-full" onclick="refill(${index})" style="color:var(--neon-green); border-color:var(--neon-green)">
                            🛒 Repor (+)
                        </button>

                        <button class="btn-action" onclick="viewHistory(${index})" title="Histórico">📜</button>
                        <button class="btn-action" onclick="addToCalendar('${med.name}', '${info.fullDate}')" title="Calendário">📅</button>
                        <button class="btn-action btn-full" onclick="editMed(${index})" style="grid-column: span 2; border-color:#444">✏️ Editar</button>
                    </div>
                `;
                list.appendChild(li);
            });

            renderChart(labels, dataPoints, bgColors);
        }

        // --- FUNÇÕES ---

        function saveMed() {
            const name = document.getElementById('medName').value;
            const stock = parseFloat(document.getElementById('medStock').value);
            const dose = parseFloat(document.getElementById('medDose').value);

            if (!name || isNaN(stock) || isNaN(dose)) return alert("Preencha tudo!");

            if (editingId !== null) {
                // Ao editar, mantemos o histórico antigo
                meds[editingId].name = name;
                meds[editingId].stock = stock;
                meds[editingId].dose = dose;
                logAction(meds[editingId], 'Edição Manual', 0);
            } else {
                const newMed = { name, stock, dose, history: [] };
                logAction(newMed, 'Criação', stock);
                meds.push(newMed);
            }

            closeModal('addModal');
            saveData();
        }

        function correction(index, days) {
            const addBack = meds[index].dose * days;
            meds[index].stock += addBack;
            logAction(meds[index], 'Esqueci de Tomar', addBack);
            alert("Estoque corrigido!");
            saveData();
        }

        function refill(index) {
            const amount = prompt(`Comprou quantos de ${meds[index].name}?`);
            if(amount && !isNaN(amount)) {
                const qtd = parseFloat(amount);
                meds[index].stock += qtd;
                logAction(meds[index], 'Reposição', qtd);
                saveData();
            }
        }

        // --- HISTÓRICO ---
        function viewHistory(index) {
            const med = meds[index];
            document.getElementById('histTitle').innerText = med.name;
            const list = document.getElementById('historyList');
            list.innerHTML = '';

            if(!med.history || med.history.length === 0) {
                list.innerHTML = '<li class="history-item">Sem histórico recente.</li>';
            } else {
                med.history.forEach(h => {
                    const li = document.createElement('li');
                    li.className = 'history-item';
                    const color = h.change > 0 ? '#0aff0a' : (h.change < 0 ? '#ff2a2a' : '#ccc');
                    const signal = h.change > 0 ? '+' : '';
                    li.innerHTML = `
                        <div>
                            <div style="color:white">${h.action}</div>
                            <div class="hist-date">${h.date}</div>
                        </div>
                        <div style="font-weight:bold; color:${color}">
                            ${signal}${h.change} (Total: ${parseFloat(h.final).toFixed(1)})
                        </div>
                    `;
                    list.appendChild(li);
                });
            }
            openModal('historyModal');
        }

        // --- CALENDÁRIO (Arquivo .ics) ---
        function addToCalendar(name, dateStr) {
            if(!dateStr || dateStr === "---") return alert("Data indefinida.");

            // Cria conteúdo do arquivo ICS
            const icsContent = 
`BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
DTSTART;VALUE=DATE:${dateStr}
DTEND;VALUE=DATE:${dateStr}
SUMMARY:Comprar ${name}
DESCRIPTION:O estoque de ${name} está acabando hoje no LuquEstoque.
END:VEVENT
END:VCALENDAR`;

            const blob = new Blob([icsContent], { type: 'text/calendar' });
            const url = window.URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `comprar_${name}.ics`;
            document.body.appendChild(anchor);
            anchor.click();
            document.body.removeChild(anchor);
        }

        // --- BACKUP & RESTORE ---
        function exportData() {
            const dataStr = JSON.stringify(meds);
            const blob = new Blob([dataStr], { type: 'application/json' });
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `backup_luquestoque_${new Date().toISOString().slice(0,10)}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
        }

        function importData(input) {
            const file = input.files[0];
            if(!file) return;

            const reader = new FileReader();
            reader.onload = function(e) {
                try {
                    const imported = JSON.parse(e.target.result);
                    if(Array.isArray(imported)) {
                        meds = imported;
                        saveData();
                        alert("Dados restaurados com sucesso!");
                    } else {
                        alert("Arquivo inválido.");
                    }
                } catch(err) {
                    alert("Erro ao ler arquivo.");
                }
            };
            reader.readAsText(file);
        }

        // --- CHART ---
        function renderChart(labels, data, colors) {
            const ctx = document.getElementById('stockChart').getContext('2d');
            if(myChart) myChart.destroy();

            myChart = new Chart(ctx, {
                type: 'bar',
                data: {
                    labels: labels,
                    datasets: [{
                        label: 'Estoque',
                        data: data,
                        backgroundColor: colors,
                        borderRadius: 4
                    }]
                },
                options: {
                    responsive: true,
                    plugins: { legend: { display: false } },
                    scales: {
                        y: { ticks: { color: '#555' }, grid: { color: '#222' } },
                        x: { ticks: { color: '#fff', font: {size: 10} }, grid: { display: false } }
                    }
                }
            });
        }

        // UI HELPERS
        function openModal(id) { document.getElementById(id).style.display = 'block'; }
        function closeModal(id) { 
            document.getElementById(id).style.display = 'none'; 
            if(id === 'addModal') {
                editingId = null;
                document.getElementById('medName').value = '';
                document.getElementById('medStock').value = '';
                document.getElementById('medDose').value = '';
                document.getElementById('deleteBtn').style.display = 'none';
                document.getElementById('modalTitle').innerText = "Novo Item";
            }
        }
        function editMed(index) {
            editingId = index;
            document.getElementById('modalTitle').innerText = "Editar " + meds[index].name;
            document.getElementById('medName').value = meds[index].name;
            document.getElementById('medStock').value = meds[index].stock;
            document.getElementById('medDose').value = meds[index].dose;
            document.getElementById('deleteBtn').style.display = 'block';
            openModal('addModal');
        }
        function deleteMed() {
            if(editingId !== null && confirm("Apagar mesmo?")) {
                meds.splice(editingId, 1);
                closeModal('addModal');
                saveData();
            }
        }

        // PWA
        if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

        init();
