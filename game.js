// ==========================================
// 1. 오디오 효과음 시스템 (Web Audio API)
// ==========================================
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();

function playTone(freq, type, duration, vol = 0.1) {
    try {
        if (audioCtx.state === 'suspended') {
            audioCtx.resume();
        }
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        
        osc.type = type;
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
        
        gain.gain.setValueAtTime(vol, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration);
        
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        
        osc.start();
        osc.stop(audioCtx.currentTime + duration);
    } catch (e) {
        // 오디오 미지원 브라우저 및 정책 차단 핸들링
    }
}

const soundEffects = {
    move: () => playTone(120, 'triangle', 0.08, 0.15),
    rotate: () => playTone(280, 'sine', 0.1, 0.12),
    drop: () => playTone(80, 'sine', 0.15, 0.25),
    clear: () => {
        playTone(523.25, 'square', 0.15, 0.1); // C5
        setTimeout(() => playTone(659.25, 'square', 0.2, 0.1), 100); // E5
    },
    hold: () => playTone(440, 'triangle', 0.12, 0.1),
    gameOver: () => {
        playTone(300, 'sawtooth', 0.3, 0.15);
        setTimeout(() => playTone(150, 'sawtooth', 0.5, 0.15), 250);
    }
};

// ==========================================
// 2. 테트리스 게임 엔진 핵심 로직
// ==========================================
const COLS = 10;
const ROWS = 20;

// 테트로미노 형태 (SRS 회전 표준 규격)
const SHAPES = {
    'I': [[0,0,0,0], [1,1,1,1], [0,0,0,0], [0,0,0,0]],
    'O': [[1,1], [1,1]],
    'T': [[0,1,0], [1,1,1], [0,0,0]],
    'S': [[0,1,1], [1,1,0], [0,0,0]],
    'Z': [[1,1,0], [0,1,1], [0,0,0]],
    'J': [[1,0,0], [1,1,1], [0,0,0]],
    'L': [[0,0,1], [1,1,1], [0,0,0]]
};

let board = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
let score = 0;
let level = 1;
let lines = 0;
let gameOver = true;
let isPaused = false;

let currentPiece = null;
let nextPiece = null;
let holdPiece = null;
let canHold = true; // 한 번의 낙하 사이클에서 한 번만 홀드 가능

let dropCounter = 0;
let dropInterval = 1000; // 기본 낙하 속도 (ms)
let lastTime = 0;
let rAFId = null;

// 테마 프리셋
const themes = [
    { name: "네온 블루", bg: "radial-gradient(circle at center, #1e1b4b 0%, #0f172a 100%)", border: "#3b82f6" },
    { name: "다크 사이버", bg: "radial-gradient(circle at center, #180828 0%, #020205 100%)", border: "#a855f7" },
    { name: "레트로 그린", bg: "radial-gradient(circle at center, #061f10 0%, #020804 100%)", border: "#10b981" }
];
let currentThemeIndex = 0;

// DOM 바인딩
const boardEl = document.getElementById('board');
const holdEl = document.getElementById('hold-panel');
const nextEl = document.getElementById('next-panel');
const scoreValEl = document.getElementById('score-val');
const levelValEl = document.getElementById('level-val');
const linesValEl = document.getElementById('lines-val');
const gameOverlay = document.getElementById('game-overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlayDesc = document.getElementById('overlay-desc');
const btnStart = document.getElementById('btn-start');

const helpModal = document.getElementById('help-modal');
const btnHelp = document.getElementById('btn-help');
const btnCloseHelp = document.getElementById('btn-close-help');
const btnConfirmHelp = document.getElementById('btn-confirm-help');
const btnTheme = document.getElementById('btn-theme');

// 보드 화면 초기 설정
function createBoardDOM() {
    boardEl.innerHTML = '';
    for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
            const tile = document.createElement('div');
            tile.id = `cell-${r}-${c}`;
            tile.className = 'tile-empty rounded-[3px] transition-colors duration-100';
            boardEl.appendChild(tile);
        }
    }
}

function createMiniDOM(container) {
    container.innerHTML = '';
    for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
            const tile = document.createElement('div');
            tile.className = 'tile-empty rounded-[2px]';
            container.appendChild(tile);
        }
    }
}

// 랜덤 블록 획득
function getRandomPiece() {
    const types = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
    const type = types[Math.floor(Math.random() * types.length)];
    return {
        type: type,
        matrix: JSON.parse(JSON.stringify(SHAPES[type])),
        x: Math.floor((COLS - SHAPES[type][0].length) / 2),
        y: type === 'I' ? -1 : 0
    };
}

// 충돌 연산
function collide(board, piece) {
    const m = piece.matrix;
    const o = { x: piece.x, y: piece.y };
    for (let r = 0; r < m.length; r++) {
        for (let c = 0; c < m[r].length; c++) {
            if (m[r][c] !== 0) {
                const nextX = c + o.x;
                const nextY = r + o.y;
                if (nextX < 0 || nextX >= COLS || nextY >= ROWS) {
                    return true;
                }
                if (nextY >= 0 && board[nextY][nextX] !== 0) {
                    return true;
                }
            }
        }
    }
    return false;
}

// 블록 보드에 고정
function merge(board, piece) {
    piece.matrix.forEach((row, r) => {
        row.forEach((value, c) => {
            if (value !== 0) {
                const targetY = r + piece.y;
                const targetX = c + piece.x;
                if (targetY >= 0) {
                    board[targetY][targetX] = piece.type;
                }
            }
        });
    });
}

// 라인 삭제 프로세스
function sweep() {
    let rowCount = 0;
    outer: for (let r = ROWS - 1; r >= 0; r--) {
        for (let c = 0; c < COLS; c++) {
            if (board[r][c] === 0) {
                continue outer;
            }
        }
        const row = board.splice(r, 1)[0].fill(0);
        board.unshift(row);
        r++;
        rowCount++;
    }

    if (rowCount > 0) {
        const scoreTable = [0, 100, 300, 500, 800];
        score += scoreTable[rowCount] * level;
        lines += rowCount;
        level = Math.floor(lines / 10) + 1;
        dropInterval = Math.max(100, 1000 - (level - 1) * 90);
        
        soundEffects.clear();
        updateUI();
    }
}

// 고스트 블록 바닥 지점 예측
function getGhostY() {
    if (!currentPiece) return 0;
    let tempPiece = {
        type: currentPiece.type,
        matrix: currentPiece.matrix,
        x: currentPiece.x,
        y: currentPiece.y
    };
    while (!collide(board, tempPiece)) {
        tempPiece.y++;
    }
    return tempPiece.y - 1;
}

// 렌더링 그리기
function draw() {
    for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
            const tileEl = document.getElementById(`cell-${r}-${c}`);
            if (!tileEl) continue;
            
            const blockType = board[r][c];
            tileEl.className = 'tile-empty rounded-[3px] transition-colors duration-100';
            if (blockType !== 0) {
                tileEl.classList.add(`tile-${blockType}`);
            }
        }
    }

    if (currentPiece && !gameOver) {
        // 고스트 블록 먼저 렌더링
        const ghostY = getGhostY();
        currentPiece.matrix.forEach((row, r) => {
            row.forEach((value, c) => {
                if (value !== 0) {
                    const targetY = r + ghostY;
                    const targetX = c + currentPiece.x;
                    if (targetY >= 0 && targetY < ROWS && board[targetY][targetX] === 0) {
                        const tileEl = document.getElementById(`cell-${targetY}-${targetX}`);
                        if (tileEl) {
                            tileEl.className = 'tile-ghost rounded-[3px]';
                        }
                    }
                }
            });
        });

        // 조작 중인 블록 렌더링
        currentPiece.matrix.forEach((row, r) => {
            row.forEach((value, c) => {
                if (value !== 0) {
                    const targetY = r + currentPiece.y;
                    const targetX = c + currentPiece.x;
                    if (targetY >= 0 && targetY < ROWS) {
                        const tileEl = document.getElementById(`cell-${targetY}-${targetX}`);
                        if (tileEl) {
                            tileEl.className = `tile-${currentPiece.type} rounded-[3px]`;
                        }
                    }
                }
            });
        });
    }
}

// 미니 패널(HOLD, NEXT) 렌더링
function drawMiniPanel(panelEl, pieceType) {
    const cells = panelEl.children;
    for (let i = 0; i < cells.length; i++) {
        cells[i].className = 'tile-empty rounded-[2px]';
    }

    if (!pieceType) return;

    const matrix = SHAPES[pieceType];
    const rOffset = Math.floor((4 - matrix.length) / 2);
    const cOffset = Math.floor((4 - matrix[0].length) / 2);

    matrix.forEach((row, r) => {
        row.forEach((val, c) => {
            if (val !== 0) {
                const targetIndex = (r + rOffset) * 4 + (c + cOffset);
                if (cells[targetIndex]) {
                    cells[targetIndex].className = `tile-${pieceType} rounded-[2px]`;
                }
            }
        });
    });
}

// 프레임 애니메이션 루프
function update(time = 0) {
    if (gameOver || isPaused) return;

    const deltaTime = time - lastTime;
    lastTime = time;

    dropCounter += deltaTime;
    if (dropCounter > dropInterval) {
        playerDrop();
    }

    draw();
    rAFId = requestAnimationFrame(update);
}

function playerDrop() {
    currentPiece.y++;
    if (collide(board, currentPiece)) {
        currentPiece.y--;
        freezePiece();
    }
    dropCounter = 0;
}

function freezePiece() {
    merge(board, currentPiece);
    sweep();
    spawnNextPiece();
    canHold = true;
    soundEffects.drop();
}

function spawnNextPiece() {
    currentPiece = nextPiece;
    nextPiece = getRandomPiece();
    
    if (collide(board, currentPiece)) {
        triggerGameOver();
    }
    
    drawMiniPanel(nextEl, nextPiece.type);
}

// 홀드 기능 구현
function playerHold() {
    if (!canHold || gameOver || isPaused) return;
    
    soundEffects.hold();

    if (holdPiece === null) {
        holdPiece = currentPiece.type;
        currentPiece = nextPiece;
        nextPiece = getRandomPiece();
        drawMiniPanel(nextEl, nextPiece.type);
    } else {
        const temp = holdPiece;
        holdPiece = currentPiece.type;
        currentPiece = {
            type: temp,
            matrix: JSON.parse(JSON.stringify(SHAPES[temp])),
            x: Math.floor((COLS - SHAPES[temp][0].length) / 2),
            y: temp === 'I' ? -1 : 0
        };
    }
    
    currentPiece.x = Math.floor((COLS - currentPiece.matrix[0].length) / 2);
    currentPiece.y = currentPiece.type === 'I' ? -1 : 0;
    
    canHold = false;
    
    drawMiniPanel(holdEl, holdPiece);
    draw();
}

// 매트릭스 90도 회전
function rotateMatrix(matrix, dir) {
    for (let y = 0; y < matrix.length; ++y) {
        for (let x = 0; x < y; ++x) {
            [matrix[x][y], matrix[y][x]] = [matrix[y][x], matrix[x][y]];
        }
    }
    if (dir > 0) {
        matrix.forEach(row => row.reverse());
    } else {
        matrix.reverse();
    }
}

function playerRotate(dir) {
    if (gameOver || isPaused) return;
    
    const originalOffset = currentPiece.x;
    let offset = 1;
    rotateMatrix(currentPiece.matrix, dir);
    
    while (collide(board, currentPiece)) {
        currentPiece.x += offset;
        offset = -(offset + (offset > 0 ? 1 : -1));
        if (offset > currentPiece.matrix[0].length + 2) {
            rotateMatrix(currentPiece.matrix, -dir);
            currentPiece.x = originalOffset;
            return;
        }
    }
    soundEffects.rotate();
    draw();
}

function playerMove(dir) {
    if (gameOver || isPaused) return;
    currentPiece.x += dir;
    if (collide(board, currentPiece)) {
        currentPiece.x -= dir;
    } else {
        soundEffects.move();
    }
    draw();
}

function playerHardDrop() {
    if (gameOver || isPaused) return;
    let dropSteps = 0;
    while (!collide(board, currentPiece)) {
        currentPiece.y++;
        dropSteps++;
    }
    currentPiece.y--;
    score += dropSteps * 2;
    freezePiece();
    draw();
}

function updateUI() {
    scoreValEl.textContent = String(score).padStart(6, '0');
    levelValEl.textContent = level;
    linesValEl.textContent = lines;
}

function triggerGameOver() {
    gameOver = true;
    cancelAnimationFrame(rAFId);
    soundEffects.gameOver();
    
    overlayTitle.textContent = "GAME OVER";
    overlayTitle.className = "text-4xl font-extrabold text-red-500 mb-4 retro-font";
    overlayDesc.innerHTML = `최종 점수: <span class="text-yellow-400 font-bold">${score} 점</span><br>최종 레벨: <span class="text-cyan-400 font-bold">${level} Lv</span>`;
    btnStart.textContent = "다시 시작";
    gameOverlay.classList.remove('hidden');
}

function togglePause() {
    if (gameOver) return;
    isPaused = !isPaused;
    if (isPaused) {
        cancelAnimationFrame(rAFId);
        overlayTitle.textContent = "PAUSED";
        overlayTitle.className = "text-4xl font-extrabold text-blue-400 mb-4 retro-font";
        overlayDesc.textContent = "일시 정지 상태입니다. 재개하려면 버튼이나 Esc를 누르세요.";
        btnStart.textContent = "계속 하기";
        gameOverlay.classList.remove('hidden');
    } else {
        gameOverlay.classList.add('hidden');
        lastTime = performance.now();
        update();
    }
}

function startNewGame() {
    board = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
    score = 0;
    level = 1;
    lines = 0;
    gameOver = false;
    isPaused = false;
    holdPiece = null;
    canHold = true;

    currentPiece = getRandomPiece();
    nextPiece = getRandomPiece();

    updateUI();
    createBoardDOM();
    createMiniDOM(holdEl);
    createMiniDOM(nextEl);

    drawMiniPanel(nextEl, nextPiece.type);
    drawMiniPanel(holdEl, null);

    gameOverlay.classList.add('hidden');
    
    lastTime = performance.now();
    dropInterval = 1000;
    dropCounter = 0;
    
    cancelAnimationFrame(rAFId);
    update();
}

// 키보드 조작 이벤트 리스너
document.addEventListener('keydown', event => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) {
        event.preventDefault();
    }

    if (gameOver) return;

    if (event.code === 'KeyP' || event.code === 'Escape') {
        togglePause();
        return;
    }

    if (isPaused) return;

    switch (event.code) {
        case 'ArrowLeft':
            playerMove(-1);
            break;
        case 'ArrowRight':
            playerMove(1);
            break;
        case 'ArrowDown':
            playerDrop();
            break;
        case 'ArrowUp':
        case 'KeyX':
            playerRotate(1);
            break;
        case 'KeyZ':
            playerRotate(-1);
            break;
        case 'Space':
            playerHardDrop();
            break;
        case 'ShiftLeft':
        case 'ShiftRight':
        case 'KeyC':
            playerHold();
            break;
    }
});

// 모바일 컨트롤 이벤트
document.getElementById('m-btn-left').addEventListener('click', () => playerMove(-1));
document.getElementById('m-btn-right').addEventListener('click', () => playerMove(1));
document.getElementById('m-btn-down').addEventListener('click', () => playerDrop());
document.getElementById('m-btn-rotate').addEventListener('click', () => playerRotate(1));
document.getElementById('m-btn-rotate-ccw').addEventListener('click', () => playerRotate(-1));
document.getElementById('m-btn-space').addEventListener('click', () => playerHardDrop());
document.getElementById('m-btn-hold').addEventListener('click', () => playerHold());

// 모달 및 설정 핸들러
btnStart.addEventListener('click', () => {
    if (gameOver) {
        startNewGame();
    } else if (isPaused) {
        togglePause();
    }
});

btnHelp.addEventListener('click', () => { helpModal.classList.remove('hidden'); });
btnCloseHelp.addEventListener('click', () => { helpModal.classList.add('hidden'); });
btnConfirmHelp.addEventListener('click', () => { helpModal.classList.add('hidden'); });

btnTheme.addEventListener('click', () => {
    currentThemeIndex = (currentThemeIndex + 1) % themes.length;
    const theme = themes[currentThemeIndex];
    document.body.style.background = theme.bg;
    boardEl.style.borderColor = theme.border;
    btnTheme.textContent = `🎨 ${theme.name}`;
});

// 초기화 호출
window.onload = () => {
    createBoardDOM();
    createMiniDOM(holdEl);
    createMiniDOM(nextEl);
};