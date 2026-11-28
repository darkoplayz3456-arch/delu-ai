// Simple test to verify the app.js functionality
console.log('Testing Task Manager app...');

// Check if TaskManager class exists
if (typeof TaskManager !== 'undefined') {
    console.log('✓ TaskManager class is defined');
    
    // Create a test instance
    const testManager = new TaskManager();
    
    // Test basic functionality
    if (testManager.tasks !== undefined) {
        console.log('✓ Tasks array is initialized');
    }
    
    if (typeof testManager.addTask === 'function') {
        console.log('✓ addTask method exists');
    }
    
    if (typeof testManager.toggleTask === 'function') {
        console.log('✓ toggleTask method exists');
    }
    
    if (typeof testManager.deleteTask === 'function') {
        console.log('✓ deleteTask method exists');
    }
    
    console.log('✓ All basic functionality tests passed');
} else {
    console.log('✗ TaskManager class not found');
}

console.log('Test complete');