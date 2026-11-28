def fibonacci(n):
    if n <= 1:
        return n
    a, b = 0, 1
    for _ in range(2, n + 1):
        a, b = b, a + b
    return b

# Calculate the 50th Fibonacci number
result = fibonacci(50)
print(f"The 50th Fibonacci number is: {result}")