const loginForm = document.getElementById("loginForm");

const registerForm = document.getElementById("registerForm");

const message = document.getElementById("authMessage");

function showLogin() {
    loginForm.hidden = false;
    registerForm.hidden = true;
    message.textContent = "";
}

function showRegister() {
    loginForm.hidden = true;
    registerForm.hidden = false;
    message.textContent = "";
}

document.getElementById("showLogin")
    .addEventListener("click", showLogin);

document.getElementById("showRegister")
    .addEventListener("click", showRegister);


// REGISTER

registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const data = {
        name: document.getElementById("registerName").value,

        email: document.getElementById("registerEmail").value,

        password: document.getElementById("registerPassword").value
    };

    try {
        const response = await fetch("/api/auth/register", {
            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify(data)
        });

        const result = await response.json();

        if (response.ok) {
            registerForm.reset();

            showLogin();

            document.getElementById("loginEmail").value =
                data.email;

            message.textContent =
                "Registration successful. Please log in.";

            message.style.color = "#4ade80";

        } else {
            message.textContent = result.message;
            message.style.color = "#f87171";
        }

    } catch (error) {
        message.textContent = "Unable to connect to server";
        message.style.color = "#f87171";
    }
});


// LOGIN

loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const data = {
        email: document.getElementById("loginEmail").value,

        password: document.getElementById("loginPassword").value
    };

    try {
        const response = await fetch("/api/auth/login", {
            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify(data)
        });

        const result = await response.json();

        if (response.ok) {
            sessionStorage.setItem(
                "statesync_token",
                result.token
            );

            sessionStorage.setItem(
                "statesync_user",
                JSON.stringify(result.user)
            );

            window.location.href = "/";

        } else {
            message.textContent = result.message;
            message.style.color = "#f87171";
        }

    } catch (error) {
        message.textContent = "Unable to connect to server";
        message.style.color = "#f87171";
    }
});