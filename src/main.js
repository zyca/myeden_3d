import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';

// --- Configuration ---
const TIME_STEP = 1 / 60;

// --- Globals ---
let camera, scene, renderer;
let world, physicsMaterial;
let controls;
let raycaster;
const objectsToIntersect = []; 
let dynamicObjects = []; // Keep track for "clear" commands
let moveForward = false;
let moveBackward = false;
let moveLeft = false;
let moveRight = false;
let canJump = false;

let playerBody;
const playerHeight = 1.6;
const playerRadius = 0.5;

// Door State
let doorMesh, doorBody;
let isDoorOpen = false;

// Builder Mode
let isBuildMode = false;
let buildType = 'box'; 
let ghostMesh;
const buildMaterialValid = new THREE.MeshBasicMaterial({ color: 0x00ff00, opacity: 0.5, transparent: true });

// AI Interface
let isChatOpen = false;
let chatInput, chatContainer;

// --- Init ---
init();
animate();

function init() {
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x87CEEB); 
    scene.fog = new THREE.Fog(0x87CEEB, 10, 50);

    camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);

    world = new CANNON.World();
    world.gravity.set(0, -9.82, 0);
    world.broadphase = new CANNON.NaiveBroadphase();
    physicsMaterial = new CANNON.Material('physics');
    const physics_physics = new CANNON.ContactMaterial(physicsMaterial, physicsMaterial, {
        friction: 0.0,
        restitution: 0.3,
    });
    world.addContactMaterial(physics_physics);

    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    document.body.appendChild(renderer.domElement);

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(50, 100, 50);
    dirLight.castShadow = true;
    scene.add(dirLight);

    setupPlayer();
    createEnvironment();
    setupBuilderMode();
    setupAIInterface(); // New AI setup
    setupControls();
    
    window.addEventListener('resize', onWindowResize);
    document.addEventListener('mousedown', onMouseDown);
}

function setupPlayer() {
    const shape = new CANNON.Sphere(playerRadius);
    playerBody = new CANNON.Body({ mass: 5, material: physicsMaterial });
    playerBody.addShape(shape);
    playerBody.position.set(0, 5, 10);
    playerBody.linearDamping = 0.9;
    world.addBody(playerBody);

    controls = new PointerLockControls(camera, document.body);

    const instructions = document.getElementById('instructions');
    instructions.addEventListener('click', () => {
        if (!isChatOpen) controls.lock();
    });

    controls.addEventListener('lock', () => {
        instructions.style.display = 'none';
        if (isChatOpen) closeChat();
    });

    controls.addEventListener('unlock', () => {
        if (!isChatOpen) instructions.style.display = 'block';
    });

    raycaster = new THREE.Raycaster();
}

// --- AI Interface Setup ---
function setupAIInterface() {
    // Create UI Elements via JS
    chatContainer = document.createElement('div');
    chatContainer.style.position = 'absolute';
    chatContainer.style.bottom = '20px';
    chatContainer.style.left = '50%';
    chatContainer.style.transform = 'translateX(-50%)';
    chatContainer.style.width = '600px';
    chatContainer.style.display = 'none'; // Hidden by default
    chatContainer.style.backgroundColor = 'rgba(0, 0, 0, 0.8)';
    chatContainer.style.padding = '10px';
    chatContainer.style.borderRadius = '5px';
    chatContainer.style.zIndex = '1000';

    const label = document.createElement('div');
    label.innerText = "Gemini Command Line (Press ENTER to send, ESC to close)";
    label.style.color = '#00ff00';
    label.style.fontFamily = 'monospace';
    label.style.marginBottom = '5px';
    chatContainer.appendChild(label);

    chatInput = document.createElement('input');
    chatInput.type = 'text';
    chatInput.style.width = '100%';
    chatInput.style.padding = '10px';
    chatInput.style.backgroundColor = '#222';
    chatInput.style.color = 'white';
    chatInput.style.border = '1px solid #444';
    chatInput.style.fontFamily = 'monospace';
    chatInput.placeholder = 'e.g., "Add a huge red ball here"';
    
    chatContainer.appendChild(chatInput);
    document.body.appendChild(chatContainer);

    // Chat Event Listeners
    chatInput.addEventListener('keydown', (e) => {
        e.stopPropagation(); // Prevent game controls
        if (e.key === 'Enter') {
            const prompt = chatInput.value;
            if (prompt.trim() !== "") {
                sendAICommand(prompt);
                chatInput.value = "Thinking...";
                chatInput.disabled = true;
            }
        }
        if (e.key === 'Escape') {
            closeChat();
            controls.lock();
        }
    });
}

function openChat() {
    isChatOpen = true;
    controls.unlock(); // Unlock pointer
    chatContainer.style.display = 'block';
    chatInput.value = '';
    chatInput.disabled = false;
    chatInput.focus();
}

function closeChat() {
    isChatOpen = false;
    chatContainer.style.display = 'none';
    // controls.lock(); // Don't auto-lock here, let user click or logic handle it
}

async function sendAICommand(prompt) {
    try {
        const playerPos = { x: playerBody.position.x, y: playerBody.position.y, z: playerBody.position.z };
        const dir = new THREE.Vector3();
        camera.getWorldDirection(dir);

        const response = await fetch('http://localhost:3000/api/command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                prompt: prompt,
                playerPosition: playerPos,
                playerDirection: { x: dir.x, y: dir.y, z: dir.z }
            })
        });

        const data = await response.json();
        console.log("AI Commands:", data);
        
        if (data.commands) {
            executeAICommands(data.commands);
            chatInput.value = "Done!";
        } else {
            chatInput.value = "Error: Invalid response";
        }
    } catch (err) {
        console.error(err);
        chatInput.value = "Error connecting to server";
    }

    setTimeout(() => {
        if (isChatOpen) {
            chatInput.disabled = false;
            chatInput.focus();
            if (chatInput.value === "Done!") chatInput.value = "";
        }
    }, 1000);
}

function executeAICommands(commands) {
    commands.forEach(cmd => {
        if (cmd.action === 'create') {
            const pos = new THREE.Vector3(cmd.position.x, cmd.position.y, cmd.position.z);
            let color = cmd.color ? cmd.color : 0xffffff;
            let scale = cmd.scale ? cmd.scale : 1;

            if (cmd.type === 'box') {
                const mat = new THREE.MeshStandardMaterial({ color: color });
                const size = new THREE.Vector3(1 * scale, 1 * scale, 1 * scale);
                const mesh = createBox(pos, size, mat, 1); // Dynamic
                objectsToIntersect.push(mesh);
                dynamicObjects.push(mesh);
            } else if (cmd.type === 'ball') {
                const mat = new THREE.MeshStandardMaterial({ color: color });
                const radius = 0.5 * scale;
                const geo = new THREE.SphereGeometry(radius);
                const mesh = new THREE.Mesh(geo, mat);
                mesh.position.copy(pos);
                mesh.castShadow = true;
                scene.add(mesh);
                
                const shape = new CANNON.Sphere(radius);
                const body = new CANNON.Body({ mass: 1 * scale }); // heavier if bigger
                body.addShape(shape);
                body.position.copy(pos);
                world.addBody(body);
                mesh.userData.physicsBody = body;
                
                objectsToIntersect.push(mesh);
                dynamicObjects.push(mesh);
            } else if (cmd.type === 'tree') {
                createTree(pos.x, pos.y, pos.z); 
                // Note: createTree currently doesn't return the mesh or support scale/color easily without refactor.
                // For now, it spawns a standard tree.
            }
        } else if (cmd.action === 'clear') {
            if (cmd.target === 'all') {
                // Remove all dynamic objects
                dynamicObjects.forEach(obj => {
                    scene.remove(obj);
                    if (obj.userData.physicsBody) world.removeBody(obj.userData.physicsBody);
                });
                dynamicObjects = [];
            }
        }
    });
}

function setupBuilderMode() {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    ghostMesh = new THREE.Mesh(geo, buildMaterialValid);
    ghostMesh.visible = false;
    scene.add(ghostMesh);
}

function updateGhost() {
    if (!isBuildMode || !controls.isLocked) {
        ghostMesh.visible = false;
        return;
    }
    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    const intersects = raycaster.intersectObjects(objectsToIntersect); 

    if (intersects.length > 0) {
        const hit = intersects[0];
        ghostMesh.position.copy(hit.point);
        ghostMesh.visible = true;
        if (buildType === 'box') {
            if (ghostMesh.geometry.type !== 'BoxGeometry') ghostMesh.geometry = new THREE.BoxGeometry(1,1,1);
            ghostMesh.position.y += 0.5;
        } else if (buildType === 'ball') {
            if (ghostMesh.geometry.type !== 'SphereGeometry') ghostMesh.geometry = new THREE.SphereGeometry(0.5);
            ghostMesh.position.y += 0.5;
        } else if (buildType === 'tree') {
             if (ghostMesh.geometry.type !== 'ConeGeometry') ghostMesh.geometry = new THREE.ConeGeometry(1, 2, 8);
             ghostMesh.position.y += 1;
        }
        ghostMesh.material = buildMaterialValid;
    } else {
        ghostMesh.visible = false;
    }
}

function onMouseDown(event) {
    if (isChatOpen) return; // Don't shoot/build if chat is open
    if (!controls.isLocked) return;
    
    if (event.button === 0 && isBuildMode && ghostMesh.visible) {
        spawnObject(ghostMesh.position);
    }
}

function spawnObject(pos) {
    // Legacy builder spawn
    if (buildType === 'box') {
        const mat = new THREE.MeshStandardMaterial({ color: Math.random() * 0xffffff });
        const mesh = createBox(pos, new THREE.Vector3(1, 1, 1), mat, 1);
        objectsToIntersect.push(mesh);
        dynamicObjects.push(mesh);
    } else if (buildType === 'ball') {
        const mat = new THREE.MeshStandardMaterial({ color: Math.random() * 0xffffff });
        const geo = new THREE.SphereGeometry(0.5);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(pos);
        mesh.castShadow = true;
        scene.add(mesh);
        
        const shape = new CANNON.Sphere(0.5);
        const body = new CANNON.Body({ mass: 1 });
        body.addShape(shape);
        body.position.copy(pos);
        world.addBody(body);
        mesh.userData.physicsBody = body;
        objectsToIntersect.push(mesh); 
        dynamicObjects.push(mesh);
    } else if (buildType === 'tree') {
        createTree(pos.x, pos.y - 1, pos.z);
    }
}

function setupControls() {
    const onKeyDown = (event) => {
        if (isChatOpen) return; // Ignore movement keys when typing

        switch (event.code) {
            case 'ArrowUp': case 'KeyW': moveForward = true; break;
            case 'ArrowLeft': case 'KeyA': moveLeft = true; break;
            case 'ArrowDown': case 'KeyS': moveBackward = true; break;
            case 'ArrowRight': case 'KeyD': moveRight = true; break;
            case 'Space': 
                if (canJump) { playerBody.velocity.y = 5; canJump = false; }
                break;
            case 'KeyE': interact(); break;
            case 'KeyB': isBuildMode = !isBuildMode; break;
            case 'Digit1': buildType = 'box'; break;
            case 'Digit2': buildType = 'ball'; break;
            case 'Digit3': buildType = 'tree'; break;
            
            // AI Toggle
            case 'Enter':
                openChat();
                break;
        }
    };

    const onKeyUp = (event) => {
        if (isChatOpen) return;
        switch (event.code) {
            case 'ArrowUp': case 'KeyW': moveForward = false; break;
            case 'ArrowLeft': case 'KeyA': moveLeft = false; break;
            case 'ArrowDown': case 'KeyS': moveBackward = false; break;
            case 'ArrowRight': case 'KeyD': moveRight = false; break;
        }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
}

function createEnvironment() {
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x55aa55 });
    const leftBank = createBox(new THREE.Vector3(-15, 0, 0), new THREE.Vector3(20, 1, 40), grassMat, 0);
    objectsToIntersect.push(leftBank);
    const rightBank = createBox(new THREE.Vector3(15, 0, 0), new THREE.Vector3(20, 1, 40), grassMat, 0);
    objectsToIntersect.push(rightBank);

    const waterMat = new THREE.MeshStandardMaterial({ color: 0x0066ff, opacity: 0.8, transparent: true });
    const waterMesh = new THREE.Mesh(new THREE.BoxGeometry(10, 0.8, 40), waterMat);
    waterMesh.position.set(0, -0.2, 0);
    scene.add(waterMesh);
    createBody(new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(10, 0.8, 40), 0);

    const oceanGeo = new THREE.PlaneGeometry(200, 200);
    const oceanMat = new THREE.MeshStandardMaterial({ color: 0x0044aa });
    const ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -2;
    scene.add(ocean);

    createHut(new THREE.Vector3(10, 0.5, 0));

    for (let i = 0; i < 20; i++) {
        const x = (Math.random() - 0.5) * 60;
        const z = (Math.random() - 0.5) * 60;
        if (Math.abs(x) < 6) continue;
        if (Math.abs(x - 10) < 5 && Math.abs(z) < 5) continue;
        createTree(x, 0.5, z);
    }
}

function createBox(pos, size, material, mass = 0) {
    const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.copy(pos);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    if (mass !== undefined) {
        createBody(pos, size, mass, mesh);
    }
    return mesh;
}

function createBody(pos, size, mass, meshRef = null) {
    const shape = new CANNON.Box(new CANNON.Vec3(size.x / 2, size.y / 2, size.z / 2));
    const body = new CANNON.Body({ mass: mass });
    body.addShape(shape);
    body.position.set(pos.x, pos.y, pos.z);
    world.addBody(body);
    if (meshRef) {
        if (mass > 0) meshRef.userData.physicsBody = body;
    }
    return body;
}

function createHut(pos) {
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x8B4513 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xA0522D });
    const width = 4, depth = 4, height = 3, thickness = 0.2;

    createBox(new THREE.Vector3(pos.x, pos.y + height/2, pos.z - depth/2), new THREE.Vector3(width, height, thickness), wallMat);
    createBox(new THREE.Vector3(pos.x - width/2, pos.y + height/2, pos.z), new THREE.Vector3(thickness, height, depth), wallMat);
    createBox(new THREE.Vector3(pos.x + width/2, pos.y + height/2, pos.z), new THREE.Vector3(thickness, height, depth), wallMat);
    createBox(new THREE.Vector3(pos.x - 1.5, pos.y + height/2, pos.z + depth/2), new THREE.Vector3(1, height, thickness), wallMat);
    createBox(new THREE.Vector3(pos.x + 1.5, pos.y + height/2, pos.z + depth/2), new THREE.Vector3(1, height, thickness), wallMat);
    createBox(new THREE.Vector3(pos.x, pos.y + height - 0.5, pos.z + depth/2), new THREE.Vector3(2, 1, thickness), wallMat);

    const roofGeo = new THREE.ConeGeometry(4, 2, 4);
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(pos.x, pos.y + height + 1, pos.z);
    roof.rotation.y = Math.PI / 4;
    scene.add(roof);
    
    const doorWidth = 2, doorHeight = 2.5;
    const doorGeo = new THREE.BoxGeometry(doorWidth, doorHeight, 0.1);
    const doorM = new THREE.MeshStandardMaterial({ color: 0x4d2600 });
    doorMesh = new THREE.Mesh(doorGeo, doorM);
    doorMesh.geometry.translate(doorWidth/2, 0, 0); 
    const hingePos = new THREE.Vector3(pos.x - 1, pos.y + doorHeight/2, pos.z + depth/2);
    doorMesh.position.copy(hingePos);
    scene.add(doorMesh);
    objectsToIntersect.push(doorMesh);

    const doorShape = new CANNON.Box(new CANNON.Vec3(doorWidth/2, doorHeight/2, 0.1));
    doorBody = new CANNON.Body({ mass: 0 });
    doorBody.addShape(doorShape, new CANNON.Vec3(doorWidth/2, 0, 0));
    doorBody.position.copy(hingePos);
    world.addBody(doorBody);
}

function createTree(x, y, z) {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8B4513 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x228B22 });
    const trunk = createBox(new THREE.Vector3(x, y + 1, z), new THREE.Vector3(0.5, 2, 0.5), trunkMat, 0);
    const leafGeo = new THREE.ConeGeometry(1.5, 3, 8);
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.position.set(x, y + 3, z);
    scene.add(leaf);
    objectsToIntersect.push(trunk);
}

function interact() {
    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    const intersects = raycaster.intersectObjects(objectsToIntersect);
    if (intersects.length > 0) {
        if (intersects[0].distance < 5 && intersects[0].object === doorMesh) toggleDoor();
    }
}

function toggleDoor() {
    isDoorOpen = !isDoorOpen;
    const targetRotation = isDoorOpen ? Math.PI / 2 : 0;
    doorMesh.userData.targetRotation = targetRotation;
    doorBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), targetRotation);
}

function onWindowResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}

function animate() {
    requestAnimationFrame(animate);

    if (controls.isLocked) {
        const inputVector = new THREE.Vector3(0, 0, 0);
        if (moveForward) inputVector.z -= 1;
        if (moveBackward) inputVector.z += 1;
        if (moveLeft) inputVector.x -= 1;
        if (moveRight) inputVector.x += 1;

        const direction = new THREE.Vector3();
        camera.getWorldDirection(direction);
        direction.y = 0; direction.normalize();
        
        const moveVec = new THREE.Vector3();
        if (moveForward) moveVec.add(direction);
        if (moveBackward) moveVec.sub(direction);
        
        const rightVec = new THREE.Vector3().crossVectors(direction, new THREE.Vector3(0,1,0)).normalize();
        if (moveRight) moveVec.add(rightVec);
        if (moveLeft) moveVec.sub(rightVec);
        
        if (moveVec.length() > 0) moveVec.normalize();
        playerBody.velocity.x = moveVec.x * 10;
        playerBody.velocity.z = moveVec.z * 10;
        
        if (playerBody.position.y <= 1.1) canJump = true; else canJump = false;
    } else {
        playerBody.velocity.x = 0;
        playerBody.velocity.z = 0;
    }

    world.step(TIME_STEP);
    camera.position.set(playerBody.position.x, playerBody.position.y + 0.6, playerBody.position.z);

    scene.traverse((child) => {
        if (child.userData.physicsBody) {
            child.position.copy(child.userData.physicsBody.position);
            child.quaternion.copy(child.userData.physicsBody.quaternion);
        }
    });

    if (doorMesh && doorMesh.userData.targetRotation !== undefined) {
        const diff = doorMesh.userData.targetRotation - doorMesh.rotation.y;
        if (Math.abs(diff) > 0.01) doorMesh.rotation.y += diff * 0.1;
        else doorMesh.rotation.y = doorMesh.userData.targetRotation;
    }
    
    updateGhost();
    renderer.render(scene, camera);
}