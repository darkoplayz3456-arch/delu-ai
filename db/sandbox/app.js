// Task Manager Pro - JavaScript Application

class TaskManager {
    constructor() {
        this.tasks = JSON.parse(localStorage.getItem('tasks')) || [];
        this.currentFilter = 'all';
        this.init();
    }

    init() {
        // DOM Elements
        this.taskForm = document.getElementById('taskForm');
        this.taskInput = document.getElementById('taskInput');
        this.prioritySelect = document.getElementById('prioritySelect');
        this.taskContainer = document.getElementById('taskContainer');
        this.emptyState = document.getElementById('emptyState');
        this.taskCount = document.getElementById('taskCount');
        this.filterButtons = document.querySelectorAll('.filter-btn');

        // Event Listeners
        this.taskForm.addEventListener('submit', (e) => this.handleSubmit(e));
        this.filterButtons.forEach(btn => {
            btn.addEventListener('click', () => this.handleFilter(btn.dataset.filter));
        });

        // Initial render
        this.render();
    }

    // Add a new task
    handleSubmit(e) {
        e.preventDefault();
        
        const taskText = this.taskInput.value.trim();
        if (!taskText) return;

        const newTask = {
            id: Date.now(),
            text: taskText,
            priority: this.prioritySelect.value,
            completed: false,
            createdAt: new Date().toISOString()
        };

        this.tasks.unshift(newTask);
        this.saveTasks();
        this.render();
        
        // Reset form
        this.taskForm.reset();
        this.taskInput.focus();
    }

    // Toggle task completion
    toggleTask(id) {
        const task = this.tasks.find(t => t.id === id);
        if (task) {
            task.completed = !task.completed;
            this.saveTasks();
            this.render();
        }
    }

    // Delete a task
    deleteTask(id) {
        this.tasks = this.tasks.filter(t => t.id !== id);
        this.saveTasks();
        this.render();
    }

    // Filter tasks
    handleFilter(filter) {
        this.currentFilter = filter;
        
        // Update active button
        this.filterButtons.forEach(btn => {
            btn.classList.toggle('active', btn.dataset.filter === filter);
        });
        
        this.render();
    }

    // Get filtered tasks
    getFilteredTasks() {
        switch (this.currentFilter) {
            case 'active':
                return this.tasks.filter(task => !task.completed);
            case 'completed':
                return this.tasks.filter(task => task.completed);
            default:
                return this.tasks;
        }
    }

    // Save tasks to localStorage
    saveTasks() {
        localStorage.setItem('tasks', JSON.stringify(this.tasks));
    }

    // Update task count
    updateTaskCount() {
        const activeTasks = this.tasks.filter(task => !task.completed).length;
        this.taskCount.textContent = `${activeTasks} ${activeTasks === 1 ? 'task' : 'tasks'} remaining`;
    }

    // Create task element
    createTaskElement(task) {
        const taskItem = document.createElement('div');
        taskItem.className = `task-item ${task.completed ? 'completed' : ''} ${task.priority}-priority`;
        
        taskItem.innerHTML = `
            <div class="task-content">
                <input type="checkbox" class="task-checkbox" ${task.completed ? 'checked' : ''}>
                <span class="task-text">${this.escapeHtml(task.text)}</span>
                <span class="task-priority priority-${task.priority}">${task.priority}</span>
            </div>
            <div class="task-actions">
                <button class="btn btn-secondary edit-btn" data-id="${task.id}">Edit</button>
                <button class="btn btn-danger delete-btn" data-id="${task.id}">Delete</button>
            </div>
        `;

        // Add event listeners
        const checkbox = taskItem.querySelector('.task-checkbox');
        checkbox.addEventListener('change', () => this.toggleTask(task.id));

        const deleteBtn = taskItem.querySelector('.delete-btn');
        deleteBtn.addEventListener('click', () => this.deleteTask(task.id));

        const editBtn = taskItem.querySelector('.edit-btn');
        editBtn.addEventListener('click', () => this.editTask(task.id));

        return taskItem;
    }

    // Edit a task
    editTask(id) {
        const task = this.tasks.find(t => t.id === id);
        if (!task) return;

        const newText = prompt('Edit task:', task.text);
        if (newText && newText.trim() !== task.text) {
            task.text = newText.trim();
            this.saveTasks();
            this.render();
        }
    }

    // Escape HTML to prevent XSS
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // Render tasks
    render() {
        const filteredTasks = this.getFilteredTasks();
        
        // Clear container
        this.taskContainer.innerHTML = '';
        
        // Show/hide empty state
        if (filteredTasks.length === 0) {
            this.emptyState.style.display = 'block';
        } else {
            this.emptyState.style.display = 'none';
            
            // Add tasks to container
            filteredTasks.forEach(task => {
                const taskElement = this.createTaskElement(task);
                this.taskContainer.appendChild(taskElement);
            });
        }
        
        // Update task count
        this.updateTaskCount();
    }
}

// Initialize the app when DOM is fully loaded
document.addEventListener('DOMContentLoaded', () => {
    new TaskManager();
});

// Add some sample data if no tasks exist
if (typeof window !== 'undefined' && localStorage.getItem('tasks') === null) {
    const sampleTasks = [
        {
            id: 1,
            text: "Welcome to Task Manager Pro! Add your own tasks.",
            priority: "high",
            completed: false,
            createdAt: new Date().toISOString()
        },
        {
            id: 2,
            text: "Try adding a task with different priority levels.",
            priority: "medium",
            completed: false,
            createdAt: new Date().toISOString()
        },
        {
            id: 3,
            text: "Mark tasks as completed when you're done.",
            priority: "low",
            completed: true,
            createdAt: new Date().toISOString()
        }
    ];
    
    localStorage.setItem('tasks', JSON.stringify(sampleTasks));
}